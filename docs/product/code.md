# NeuralGTR Code

Status (2026-12-18): **released** in the desktop app ([desktop.md](desktop.md)); `ngtr` runs the same agent in a terminal.

The coding agent in the desktop app and `ngtr`: the workspace, tools, permissions and the sandbox, sessions, skills, MCP,
automations and everything else Code does. The desktop app around it (the shell, updates, signing in) is in
[desktop.md](desktop.md), and local models are in [local-models.md](local-models.md).

## Contents

- [Overview](#overview)
- [Using it](#using-it)
- [Rewind](#rewind)
- [Steering](#steering)
- [After a crash](#after-a-crash)
- [Commenting on code](#commenting-on-code)
- [Side questions in Code](#side-questions-in-code)
- [A quieter transcript](#a-quieter-transcript)
- [Goal mode](#goal-mode)
- [Session tabs](#session-tabs)
- [Several sessions and worktrees](#several-sessions-and-worktrees)
- [Sessions that work together](#sessions-that-work-together)
- [Finding past work](#finding-past-work)
- [Exporting and importing a session](#exporting-and-importing-a-session)
- [Inspector](#inspector)
- [Where your files are](#where-your-files-are)
- [File previews](#file-previews)
- [Projects with several folders](#projects-with-several-folders)
- [Opening in your editor](#opening-in-your-editor)
- [When a folder moves](#when-a-folder-moves)
- [Starting without a folder](#starting-without-a-folder)
- [When a model answers with code](#when-a-model-answers-with-code)
- [Project instructions: AGENTS.md first](#project-instructions-agentsmd-first)
- [Prompts per model family](#prompts-per-model-family)
- [The .neuralgtr folder](#the-neuralgtr-folder)
- [Project map](#project-map)
- [Mentions](#mentions)
- [References](#references)
- [Skills and slash commands](#skills-and-slash-commands)
- [Formatters](#formatters)
- [Diagnostics after edits](#diagnostics-after-edits)
- [Hooks](#hooks)
- [Plugins](#plugins)
- [MCP servers](#mcp-servers)
- [MCP servers in chats](#mcp-servers-in-chats)
- [Terminal](#terminal)
- [The agent browser](#the-agent-browser)
- [Running without a window](#running-without-a-window)
- [Attention](#attention)
- [Automations](#automations)
- [ngtr](#ngtr)
- [In your editor: ngtr acp](#in-your-editor-ngtr-acp)
- [Settings](#settings)
- [What is built](#what-is-built)
- [Compaction](#compaction)
- [Pictures in a long session](#pictures-in-a-long-session)
- [Subagents](#subagents)
- [Subagents that edit](#subagents-that-edit)
- [Subagents of subagents](#subagents-of-subagents)
- [Subagents in the background](#subagents-in-the-background)
- [Custom agents](#custom-agents)
- [Model variants](#model-variants)
- [Target: as capable as the best coding agents](#target-as-capable-as-the-best-coding-agents)
- [Tools](#tools)
- [Secrets](#secrets)
- [Retries](#retries)
- [Usage limits](#usage-limits)
- [Cache warming](#cache-warming)
- [Code mode](#code-mode)
- [Permissions](#permissions)
- [Turning the sandbox on or off](#turning-the-sandbox-on-or-off)
- [The sandbox on Linux](#the-sandbox-on-linux)
- [The sandbox on Windows](#the-sandbox-on-windows)
- [Permission rules](#permission-rules)
- [Managed policy](#managed-policy)
- [Sessions kept to this computer](#sessions-kept-to-this-computer)
- [Sessions on a cloud computer](#sessions-on-a-cloud-computer)
- [Computer access](#computer-access)
- [Remembered approvals](#remembered-approvals)
- [Screen control](#screen-control)
- [Safety from repo content](#safety-from-repo-content)
- [Undo and review](#undo-and-review)
- [Context](#context)

## Overview

**NeuralGTR Code**, the app's `/app/code` page (**File → Open Code**, ⌘⇧C, or **Code** in the sidebar). It
opens in the same window shell as chats: the sidebar keeps its width, **Settings** and **Account**
(Code adds **Donate** there, since it has no chat header), and switching between chats and Code changes only what is in the
sidebar's middle (chats, or Code's projects, with **← Chats** above **Code** to go back) and the main column, without loading a new page (`components/chat/chat-app.tsx`;
the address is `/app/code` or `/app`, and Back works). Both views stay mounted once opened (React `Activity`), so a switch
never reloads Code, and a chat keeps its draft and place; Code's script is fetched while the app is idle, so the first switch
shows it at once. Only what changes moves: the main column and the sidebar's list slide a few pixels toward the view you
picked as they fade (a view transition, about a quarter of a second, scoped in
`globals.css`; none with reduced motion). In Code the sidebar drops
**New chat** and **Search chats**, and a project's **+** and **⋯** buttons show on hover; ⌘O (**File → New Chat**) starts a new session in the open project, and ⌘K
(**Search Chats**) opens **Search sessions** above the project list (`CODE_NEW_EVENT`, `CODE_SEARCH_EVENT` in
`code-workspace.tsx`). In chats both act on chats as before.

A chat's task can move into a new session here with the chat's context: **Continue in Code** in a chat's **⋯** menu, or
the model's `continue_in_code` tool, opens a dialog to pick the project and check the goal, then starts the session with
the goal and the chat's latest messages as its first message ([Continue in Code](web.md#continue-in-code)). In a browser
the same item gives an `ngtr --from-chat` command instead.

Every tool step of a turn is one request to `/api/chat`. Steps have their own per-minute limit (120, apart
from the messages-per-minute setting) and share the replies-at-once and daily limits with chats
([Accounts](accounts.md#usage-and-limits)). When a quick run of steps reaches one, the step waits the
`Retry-After` time and tries again (`streamCompletion`, `rateLimitWait` in `lib/chat/api-client.ts`, up to 6
tries) instead of ending the turn with "You're sending messages quickly"; the daily limit is not retried.

## Using it

1. **Open folder…** picks a project, or **Start without a folder** makes a new one (see below). The
   home folder itself, the disk root and system folders are refused (`projectFolderAllowed`).
2. Each project has **sessions**; they keep running in the background while another one is open, and
   are kept in this app's storage (IndexedDB `neuralgtr-code`). Several can run on one project at once:
   while one runs or waits for you, the sidebar shows what it is doing under its title ("Running npm test",
   "Editing lib/posts.ts", "Waiting for your OK" in amber; `lib/agent/activity.ts`). **Rewind** and **Undo all changes** are
   refused while another session on the same project is running, so it can't undo that session's edits.
3. Describe the task, pick a model (the same picker as chats, with **Connect a provider** and any model id typed into its box,
   shared with chats; the line under the box says where the task goes; each session keeps its own model, also after a restart) and a mode: **Ask first**, **Auto-edit**, **Full auto** or
   **Plan** (read-only; it ends with a plan to approve with **Approve and start**).
   **+** (or dropping files on the session, or pasting) attaches text, code, PDF and zip files, and
   images when the model can see them; they go with the task the same way as in chats. The ring next to
   the model is the chat's context meter (an estimate: the conversation, tool output and attachments).
   The **mic** beside the send button turns speech into text in the box, exactly as in chats ([Voice input](web.md#voice-input)).
   While a reply hasn't started, the chat's wait line shows (dots, then "Starting the GPU…" or
   "Waiting for <provider>…"), so a model that is slow to start doesn't look like a frozen app.
   While the model writes a tool call (a whole file in `write_file` can take a while), the transcript
   says what is coming instead, such as "Writing index.html… · 2,400 characters".
4. Every edit shows as a diff; commands show their output; a call that needs the user's OK waits
   with **Decline**, **Always allow** (a command prefix for this project, or all edits for the
   session; [permission rules](#permission-rules)) and **Run**/**Allow**. Anything else, such as a click or a script in a page,
   has no **Always**: the yes is for that call, also on a paired phone. An answer counts only for the question it was given to:
   one that comes late, after an answer elsewhere, is dropped, and a yes in the first half second of a new question isn't taken, as
   it was meant for the one before. For a call inside a [script](#code-mode) the question shows that call.
   Characters in it that can't be seen, move the cursor or turn the writing direction round are written out, such as `<U+202E>`
   (`web/src/lib/agent/visible.ts`), also in diffs, so a call or a change can't look like another one. So are spaces that look like the usual one and aren't, which a shell doesn't take as one. Joiners and emoji styles stay where a script or an emoji needs them, and the wide space beside Chinese and Japanese. When only the line endings change, or a file has both kinds, the diff
   says how each line ends (`<U+000D>`); a command always shows them, as a shell passes them on.
   What is asked about is there whole, on a paired phone too: where a file is moved to, what is typed into a page, and an edit's diff, which isn't cut while it waits; one that replaces a text everywhere says so, a box that scrolls says how many lines are below its edge, and
   `ngtr` without its full screen prints the change and a plugin's note above the question.
   While it works, the box stays open: a message sent then [steers the running turn](#steering).
5. **Changes** (in the Inspector) shows every file changed in the session as a diff, **Undo all changes in this
   session**, and **Commit all** with the user's own message (the agent never commits). Before the session's first
   checkpoint it lists everything that isn't committed, new and staged files too: what **Commit all** would take.
   **Rewind** under any message goes back to before it ([rewind](#rewind)).

## Rewind

**Rewind** sits under every message you sent (shown on hover on wide screens) and beside every checkpoint in
the Inspector's **Overview**. It opens a small menu (a sheet at the bottom on phones) with what to put back:

| Option | Files | Conversation |
| --- | --- | --- |
| **Files and conversation** | back to before the message | the message and everything after it is removed; its text goes back in the box |
| **Conversation only** | stay as they are now | as above |
| **Files only** | back to before the message | stays; the agent gets a note that the files were put back, so it reads a file again before changing it |

The file options need the checkpoint taken before that message (**Checkpoints** in [Settings](#settings));
without one the menu offers only **Conversation only** and says why. Checkpoints of one folder are made one after the
other. An app that is killed while it makes one doesn't hold up the next: its lock says which process it is of, and is cleared once that
process is gone (after 10 minutes where that can't be told, as for a lock of git's own; `snapshots.ts`). Putting files back is refused while
another session works in the same folder. Clicking a checkpoint's label in the Inspector scrolls to its
message. The host does it (`session.rewind` with `restore`, `rewind` in `web/src/lib/agent/host.ts`;
menu in `components/code/rewind-menu.tsx`), so a phone or `ngtr` gets the same three choices.

After a rewind a line above the box offers **Redo**: it puts back the messages the rewind removed and, when the
rewind changed files, the folder as it was just before it (the host saves a checkpoint of the folder first). Several
rewinds come back one per click, newest first. Redo is offered until something new happens in the session (a message,
a reply) and is kept in the host's memory only, so it is gone after the app restarts. If no checkpoint could be saved
before the rewind, Redo brings back the conversation and says the files stayed as they are. Like a rewind it is
refused while the session or another one in the same folder is working (`session.redo`, `redo` in `host.ts`; the
session's `redo` count says how many are left). `ngtr`'s `/redo` is the same command.

## Steering

A message sent while the agent works doesn't wait for the turn to end: it shows in the transcript at
once and is added to the running turn before the next model call (`RunOptions.inbox` in
`web/src/lib/agent/loop.ts`), so the agent can change course mid-task ("use the existing helper
instead"). One sent during the last step keeps the turn going to answer it; one that arrives as the
turn ends (after a plan or a question, say) starts the next turn by itself. While it waits it shows as
a dashed bubble, **Added before the next step**. Only plain text steers: attachments and `/` commands go
with the next message. **Stop** ends the turn and drops messages it hadn't taken yet; a message sent
after that is a new turn.

To keep a message for later instead, press **Alt+Enter** (or the clock button next to **Add to the task**): it waits
as **Sent when this turn ends** and isn't shown to the agent until the turn is over, then goes as the next message
(`session.steer` with `queue: true`). Use it for the next task ("then update the docs") when the current one shouldn't
change course. The same works in [`ngtr`](#the-full-screen-interface) (**Alt+Enter** while it works) and on a paired
phone ([phone.md](phone.md), the clock button next to **Send**).

## After a crash

A turn that was running when the app crashed or quit continues the next time the app opens its Code sessions. When a
turn starts, the agent host writes a **claim** into the session's file at once: the run context the turn needs to run
again (project, model, sandbox). Your message is saved at once too, and the reply every few seconds while it is written, so
the agent goes on from what you asked and what it had done. The claim is cleared when the turn ends, so one found on load means the app stopped in
the middle (`recoverTurns` in `web/src/lib/agent/host.ts`).

- Tool calls that were still running are marked **stopped**. The agent gets a note saying they may or may not have
  taken effect, so it checks before redoing one. Nothing is run again by itself.
- The transcript says so: **The app stopped in the middle of this turn, so NeuralGTR Code continued it.**
- A turn is continued at most twice in a row (`MAX_RECOVERY_ATTEMPTS`). After that, or for an automation run (its
  schedule runs it again), the session shows an error and waits for your next message.
- The permission mode, saved rules and the sandbox apply as for any turn. The sandbox is decided by the main process
  from the project as it is now, not from the saved claim.
- Only the desktop app does this, since its one host owns its sessions folder. Several `ngtr` processes share theirs,
  so `ngtr` leaves claims alone (`ngtr -c` continues the last session by hand). A client can't send a session with a
  claim of its own: the host drops it, so a paired device can't plant a turn for the next start.

## Commenting on code

Select lines in any diff (an edit's card in the transcript, or **Inspector → Changes**) and a small toolbar offers
**Comment**: the file, the line numbers in the file as it is now and the selected code go into the message box as
a reference, with the cursor under it for your comment (`codeCommentBlock` in `web/src/lib/agent/code-comment.ts`;
diffs mark their lines with `data-code-path` and `data-line`, and the toolbar is the chats' one,
`components/chat/selection-toolbar.tsx`). Only removed lines have no number in the new file, so their reference
names just the file. The comment is part of your next message, so any model sees exactly which code you mean;
while the agent works it [steers the turn](#steering) like any message. Selecting text in one of the agent's replies
shows nothing, so selecting and copying aren't in the way.

## Side questions in Code

**Side question** in the diff toolbar, or `/btw question` in the composer, asks about the session in a panel without
adding to it (`components/chat/side-question-panel.tsx`, `hooks/use-side-question.ts`, the lifecycle in
`lib/chat/side-question-machine.ts`). It goes to the session's model with no tools, search or Think, and up to 1,500
tokens: the messages you sent, the agent's replies, its plans and one line per tool call (`sessionAsMessages` in
`web/src/lib/agent/transcript.ts`), newest first up to 24,000 characters. After two minutes without an end it gives
up with a message. `/btw` works while a turn runs, since it never touches the turn; **Ask the agent** puts the
question (and its quote) in the message box instead, and **Ask another** keeps the quote for a new question. A side
question isn't kept: closing the panel, or switching sessions, ends it. Your own long messages
(a pasted log or file) fold to their first lines with **Show more**, the same rule as in chats
([web.md](web.md#long-messages)).

## A quieter transcript

Lookups and commands (reads, searches, listings, git status and diffs, web searches and fetched pages, reading
output, loading a skill, task-list updates, and commands the agent runs) show as one quiet line, alone or in a run:
"Ran 4 commands, read 3 files", a lone call's own line ("Loaded the skill browser"), or what the running one is doing; it opens to their cards, and a failed one is
counted in red (`transcriptEntries` in `web/src/lib/agent/transcript.ts`). Edits, background commands, subagents,
questions and anything waiting for your OK (a command you're asked to allow) always show as their own cards, and a reply with only tool calls takes no room. Only the view changes: the model gets
every call and result as before.

Thinking, retries, summaries, changed instructions and the app's own notes use the same kind of line at the left edge
(`components/code/note-row.tsx`): an icon and a few words, opening to the detail when there is some.

## Goal mode

`/goal <objective>` keeps the agent working on one objective across turns, without you sending "go on".
After each turn a short check (the same model, its own prompt, `goalCheckPrompt` in
`web/src/lib/agent/goal.ts`) reads the end of the work and answers **done**, **blocked** or **continue**;
on **continue** the agent gets a note (marked as sent by the app, not you) with what's left and starts the
next turn. A claim alone doesn't count as done: the check wants tests or a run that shows it.

| It ends when | Why |
| --- | --- |
| the check says **done** | the goal is met and shown to work |
| the check says **blocked**, or the check itself fails | only you can unblock it (a decision, a key, a question) |
| 10 turns have run (`GOAL_ROUNDS`) | so a goal can't run on forever |
| 2 turns in a row changed nothing (`GOAL_STALL`) | no edit, no command that worked: it's stuck |
| the agent proposes a plan or the turn ends in an error | it waits for you |
| you press **Stop** or send another message | you took over |

A bar above the box shows the objective and where it stands (turn 3 of 10, checking, met, or why it
ended); sending `/goal` again starts it afresh. The host runs the loop (`send` in
`web/src/lib/agent/host.ts`; the lifecycle is a pure state machine in `goal.ts`), so it keeps going with
the window closed, and the permission mode still decides what each turn may do.

## Session tabs

In the desktop app the open sessions are tabs across the top of Code (`components/code/session-tabs.tsx`). Opening a
session in the sidebar opens its tab, or shows the one it has. Closing a tab only puts the session away: it stays in the
sidebar, and a turn it is running goes on.

- **What each is doing:** a pulsing dot while it works, an amber one while it waits for you, and a plain dot with a bolder
  name when it finished while you were in another tab. Screen readers get the same in words.
- **+** or ⌘T starts a session in the same project in one more tab, also beside an empty one; **New session** (⌘O) uses the open one if it is still empty. The **×** on a tab, a middle click or ⌘W closes it; ⇧⌘T opens the last
  closed one again, where it was; ⌃Tab and ⌃⇧Tab go through them ([your own keys](web.md#keyboard-shortcuts) work too).
  With the last tab closed, the page offers **New session** and **Reopen closed tab**.
- **Reorder** by dragging, or with **Move left** and **Move right** in the **⋯** menu (also a right click on a tab), which
  has the closing and window actions as well. Arrow keys move between tabs that have the focus.
- **In a window of its own:** the arrow button at the end of the row, or **Open in new window** in the menu; a tab also
  moves to any other open window ([Windows](desktop.md#windows)).
- **What you were writing** stays with its session: text and attachments not sent yet are there when you come back to the
  tab. They are kept until the window closes, not longer.
- **After a restart** the tabs come back in their order, with the same one open. The main process keeps them with the
  window (`windows:tabs`); a session deleted meanwhile is left out.
- At most 30 tabs are open in a window; one more closes the first. The rules are a pure machine
  (`lib/agent/session-tabs.ts`), driven by `hooks/use-session-tabs.ts`.

A browser paired with the computer shows one session at a time, without tabs: the tabs belong to the computer's windows.

## Several sessions and worktrees

Several sessions can work on one project at once: each runs on its own, and the sidebar shows under each
project what every session is doing now (reading, running a command, waiting for you). Sessions that share
a folder also share its files: a file one working session edited is held until its turn ends, so another can't
change it meanwhile ([Sessions that work together](#sessions-that-work-together)); **Rewind** is refused while
another session works in the folder, and an automation skips a run then.

### Worktrees

For work that shouldn't touch the folder until you've looked at it, pick **New session in a worktree** in a
project's **⋯** menu (opt-in, per session). The desktop app makes a git worktree of the project
(`desktop/src/code/worktrees.ts`): its own checkout in `~/NeuralGTR Code/.worktrees/<project>/`, on a new
branch `ngtr/session-…` from the branch the project is on. The session's files, commands, terminal,
**Changes** and checkpoints all work in that checkout; it is still listed under its project, and saved
approvals and approved hooks are the project's.

The branch shows in the session's header. Its menu says how many commits the branch has that the base
doesn't and whether anything is uncommitted, and has:

| Action | What it does |
| --- | --- |
| **Merge into &lt;base&gt;** | Merges the branch in the project's own folder: a fast-forward when the base hasn't moved, else a merge commit. Refused, with the reason, while the worktree has uncommitted changes, the folder isn't clean or is on another branch, or there is nothing new. On a conflict the merge is undone and the files are named; ask the agent to merge the base into its branch and fix them. |
| **Remove worktree** | Deletes the checkout; the branch stays, so its commits aren't lost. Asks again before throwing away uncommitted changes. The session can still be read. |

Deleting a worktree session removes its worktree the same way. The project needs to be a git repository
with at least one commit, on a branch. With the project's sandbox on, git runs in it
too: a worktree session's commands may also write the repository's git folder (where its index, objects and
refs live), as a session in the project itself may write its `.git`. If your git signs commits with a key in
`~/.ssh` or a keychain, a merge that needs a merge commit can't be signed from the sandbox; the app says so and
gives the `git merge` command to run yourself (or turn the sandbox off, the default).

### Session and worktree tools

The agent can name its session and manage the project's worktrees itself (run by the agent host, `host.ts`;
channels `code:agent-worktree-*` in `desktop/src/code/host.ts`):

| Tool | What it does | Asked |
| --- | --- | --- |
| `rename_session` | Gives the session a new title. | no |
| `list_worktrees` | The project's worktrees: id, branch, folder, and which session works in each. | no |
| `create_worktree` | A new session worktree (`ngtr/session-…`) from the project's branch; with `move: true` the session moves into it. | like an edit |
| `move_to_worktree` | Moves the session into a worktree no other session uses: from the next tool call on, its tools work in that folder, and later messages too. What was left uncommitted in the old folder stays there. | like an edit |
| `remove_worktree` | Removes a session worktree no session works in. Refused with uncommitted changes (never forced); the branch is deleted only when merged (`git branch -d`), otherwise kept and named. A subagent's or helper's worktree ends with its work, and other worktrees are removed in the window. | like an edit |

The main process checks the rules again (a session's worktree, of this project, not in use). Only the desktop app
offers the worktree tools; `ngtr` offers `rename_session`. A helper session only renames (its lead owns its
worktree), and automations and subagents get none.

## Sessions that work together

Sessions in one project know about each other and can split a task between them. It's on by default and turned
off in **Settings → Code → Sessions that work together**. The agent host runs it (`web/src/lib/agent/host.ts`; the
pure parts, such as the board's text, held files and the caps, are in `web/src/lib/agent/team.ts`). These tools are
offered to every session except automation runs and `ngtr`:

| Tool | What it does | Asked? |
| --- | --- | --- |
| `team_board` | Lists the project's sessions: what each is doing (its task list's current step), whether it is working or waiting for you, its folder or branch, which files it is editing now, who leads whom and who waits for whom. | No |
| `message_session` | Sends another session of the project a message ("I changed the API in `server.ts`, update the client"). | No |
| `wait_for_sessions` | Waits until the named sessions (by default its own working helpers) end their turns or stop to ask you something, then returns each one's state and last reply. At most 60 minutes (20 by default). A wait that would close a loop (A waits for B, which waits for A) is refused. | No |
| `start_helper` | Starts a [helper session](#helper-sessions). | Yes, unless the session is in full auto |
| `merge_helper` | Merges a helper's branch into the lead's folder. | Always, like a commit |

- **Files are held.** A file that a working session edited in its turn (edits, writes, patches, moves, deletes) is
  held until the turn ends. Another session working in the same folder can't change it meanwhile. Its call fails
  with a note naming the session that holds it, so its agent works on other files, sends a message or waits.
  Sessions in their own worktrees never collide, since each has its own copy of the files.
- **Messages.** A working session gets a message before its next step, as a note in its transcript. An idle
  session that is the sender's lead, helper or fellow helper starts a turn with it. Any other idle session gets it
  with its next turn. Agents are told that these notes come from other agents, not from you, and that your
  instructions win.
- **The team can't run forever.** Turns a team starts on its own (a helper's end waking its lead, a message waking
  an idle helper) are capped at 24 per message you send to any of its sessions (`MAX_TEAM_WAKES`). Past that,
  notes wait for the next turn.

### Helper sessions

A session becomes a **lead** when it calls `start_helper`. The agent is told to do that when you ask for helpers, a
team or parallel sessions on a big task. Each call starts a **helper session**:

- **A full session of its own,** listed indented under its lead in the sidebar, with a **Helper of …** chip in
  its header (the lead shows **Lead · N helpers**). You can open it, watch it, answer its questions, steer it or
  stop it like any session. Its first message is the lead's brief, marked **From the lead session …**.
- **In its own worktree,** made from the lead's folder by the desktop app (`code:helper-worktree`) on a branch
  `ngtr/helper-…`, so helpers never touch the lead's files or each other's. It runs in the lead's permission mode
  with computer access off, and can't start helpers of its own.
- **Reports back.** When a helper's turn ends, its lead gets a note with its last reply. An idle lead starts a
  turn with it, so it can review the branch (`git_diff` with the branch as `ref`), send the helper changes, or merge
  it. A lead can also `wait_for_sessions` instead of going on with its own part.
- **Merging** (`merge_helper`, asked every time): what the helper left uncommitted is committed on its branch
  (unsigned, the same way a [subagent's](#subagents-that-edit) is), then the branch is merged into the lead's folder
  the way a [worktree session's](#worktrees) is. The same refusals apply: the lead's folder must be clean and on
  its base branch, and on a conflict nothing is merged and the files are named. A merge is also refused while
  another session works in the lead's folder. The helper's worktree stays, so it can go on if asked. Remove it
  from the helper's branch menu when you're done.
- **Caps:** at most 4 helpers of one lead work at once (`MAX_RUNNING_HELPERS`), and 8 in all that aren't archived
  (`MAX_HELPERS`). Plan mode doesn't start helpers. Propose the split in the plan, and the helpers start once it's
  approved.
- A helper's model calls go through the same `/api/chat` as every turn's, each counted against the same limits.
  An idle helper or lead is woken only while the app's background process has its run context from this launch.
  After a restart, notes wait for your next message.

## Finding past work

**Search sessions** at the top of the sidebar finds sessions by their title, your messages, the agent's
replies and the files they changed (every word must match; `searchSessions` in
`web/src/lib/agent/session-search.ts`); each hit shows where it matched. A session that finished while
you were elsewhere gets a dot until you open it. **Archive** (in a session's row) takes it out of the
list without deleting it: archived sessions sit under **Archived (n)** at the end of the project and still
show up in search; a new message to one brings it back.

The agent can search too: `search_sessions` looks through the same project's other sessions and returns
each match with its date, branch, the files it changed and its last reply, so "do it like we did last
week" works. It reads only sessions of the project it is in. In the desktop app and `ngtr` it uses a full-text index
kept beside the session files (`index.db`, SQLite FTS5 through Node's `node:sqlite`; `lib/agent/node/search-index.ts`):
it ranks by relevance with title matches first and matches word starts, so "deploy" finds "deployment". The index is a
cache, rebuilt from the session files when they load; if it can't be opened, the search runs over the sessions in
memory as before.

## Exporting and importing a session

A session can go into a file and come back, to keep it, move it to another computer or share it
(`web/src/lib/agent/session-export.ts`, format `neuralgtr-code-session/v1`). The Inspector's **Overview** has two buttons:

| Button | What the `.json` file holds |
| --- | --- |
| **Export session** | The whole conversation: messages, the agent's steps and tool outputs, subagents' steps, the task list, its mode, model, variant and agent. |
| **Export to share (no secrets, files or paths)** | The same, with common secret shapes redacted (API keys and tokens, private keys, `password=`/`token=` values, passwords in URLs); file contents removed (every tool output, the text a write, edit, patch or script call carried, attachments' contents, diffs, screenshots and artifacts); the project's folder (and in a worktree session the worktree's too) replaced by `<project>` and home folders by `~`. |

Neither keeps what belongs to this computer: checkpoints (the files' snapshots), the worktree, a running turn, a lead or
automation, plugin context. Redaction catches the usual shapes, not every secret, so read a file before you share it.

**Share link…**, above the two buttons, publishes the same stripped session as a read-only link on the account's
service instead of a file, with which project files each edit changed (and, if you tick **Include the changed lines**,
those lines). Signed out, it offers to sign in; with **Shared chats** off in Settings → Your data it says so. Sharing
the session again updates what the link shows; **New link** and **Delete link** replace or end it. What a link holds
and leaves out is in [Code session links](sharing.md#code-session-links); `ngtr session share` does the same from a
terminal, and `/share` inside an `ngtr` run shares the session it is working in.

**Import a session…** in a project's **⋯** menu reads such a file into a new session of that project, with a new id;
steps that were running when it was exported show as stopped. A file that isn't a session, or whose steps don't have
the shape the app reads, is refused whole with the reason. `ngtr session export|import` read and write the same file
([ngtr for scripts](#ngtr-for-scripts)), so a session moves between the app and a terminal either way.

## Inspector

The panel on the right of a session (`components/code/inspector.tsx`; docked on windows 1024 px and wider,
a drawer on narrower ones; the button at the top right opens and closes it). On wide windows every session opens
with it on **Overview**. Tabs:

| Tab | What it shows and does |
| --- | --- |
| **Overview** | Status (working, waiting for you, done) with **Stop**; **Subagents** and **Running now** (below); the model and where it sends the code; the permission mode as a choice with each mode's meaning; the project folder (**Show in Finder**), sandbox, a **Network** switch for commands, whether there is an AGENTS.md and a git repository; the session's name (editable), when it started, messages, tool calls (reads, edits), files saved, commands (failed ones in red), subagents, errors, **Tokens used** (the providers' own counts, in and out, with the share read from the [prompt cache](providers.md#prompt-caching); shown once a provider has sent a count), **By subagents** (what their own steps used) and a context bar with what fills it (below); the task list; every checkpoint with **Rewind**; the project's always-allowed commands (remove one with ×); **Share link…**, **Export session** and **Export to share** ([Exporting and importing a session](#exporting-and-importing-a-session)); **Delete session**. |
| **Files** | Every file in the project with a filter, and a [preview](#file-previews) of the one you click. The Inspector widens while one is open. |
| **Changes** | The session's changes as diffs, **Undo all changes in this session**, **Commit all**. |
| **Terminal** | The project's own shell, with the same sandbox setting as the agent's commands; the agent can read it ([Terminal](#terminal)). |
| **Browser** | The built-in browser you and the agent share: tabs, address and search, find, zoom, downloads, history, and a sign with **Stop** while the agent uses a page. The Inspector widens on this tab so pages get room ([The agent browser](#the-agent-browser)). |
| **Skills** | Every skill (this project's, yours, built in, and those of connected [MCP servers](#skills-from-mcp-servers), each naming its server) with an on/off switch; new, edit, delete, import and export ([Skills and slash commands](#skills-and-slash-commands)). |

The tabs are icons, each named when pointed at, with the open one's name beside it, so all of them fit the panel in every
language. The message box keeps its buttons in one row beside the panel (the model's name shortens first); on phones the
session's settings get a row of their own above.

The header shows a status chip while the agent works or waits for an OK; the tabs are only in the Inspector, so the
header stays short. In the desktop app it also has the **models running** button of the chats
([local-models.md](local-models.md)). **⌃`** opens and closes the terminal ([your own keys](web.md#keyboard-shortcuts) work too). Numbers come from `lib/agent/stats.ts`.

- **Subagents** is the live tree of the last message's subagents ([The subagent tree](#the-subagent-tree)).
- **Running now** (`components/code/running-now.tsx`) is there while something runs: the call being run; commands left in the
  background (`code:background-list`, read every 3 seconds on the computer itself, not on a paired device); and helper
  sessions at work, a click away.
- **What fills the context** (`contextParts`): instructions and tools, the summary of earlier work, your messages, files,
  pictures, replies, thinking, files read, edits, commands, web pages, subagent reports and other tools, largest first.
  Only what the next request carries counts, so it drops after a [summary](#compaction). The parts are estimates (about 4
  characters a token); instructions and tools are what the provider counted beyond the rest, so they show from the first
  counted step on.

## Where your files are

Code always shows where the project is, so the files are easy to find (`components/code/files-panel.tsx`,
`lib/agent/files.ts`):

- The session header shows the folder (`~/NeuralGTR Code/Untitled 1`; a click shows it in Finder); an
  empty session shows it too, with the model, mode and command settings.
- The Inspector's **Files** tab lists every file in the project (up to 20,000, without what git ignores); a click [previews it](#file-previews). Each has
  **Show in Finder**, and pages, images, PDFs and text files also **Open** in their default app (an `index.html` opens in the browser).
- After each turn that saved files, a card lists them (**new** or **changed**) with the folder and the
  same buttons. Every turn keeps its card in the session's history: the latest is open, earlier ones fold
  to one line (**3 files changed: index.html, style.css, app.js**) that opens to the same list. Messages
  sent while the agent works belong to the turn they joined.

The main process does the opening: `code:reveal` (the project, or one file in it) and `code:open`, which
resolves the path inside the project (symlinks included) and opens only `.html`, `.htm`, `.svg`, images,
`.pdf`, `.txt` and `.md` (`canPreview`), never scripts or apps that macOS would run.

## File previews

A click on a file in **Files** shows it there, without another app (`components/code/file-preview.tsx`), and follows
the file as the agent changes it:

| File | Shown as | Biggest |
| --- | --- | --- |
| PDF | its pages, drawn as you scroll | 50 MB |
| Word (`.docx`, `.docm`) | headings, text, lists, tables and pictures | 25 MB |
| Excel (`.xlsx`, `.xlsm`) | each sheet as a table: the first 1,000 rows and 50 columns | 25 MB |
| PowerPoint (`.pptx`, `.pptm`) | each slide's text, tables and pictures, up to 200 slides | 50 MB |
| Pictures (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG) | the picture | 25 MB |
| Markdown | formatted, or its source | the first 1 MB |
| Anything else that is text | the text, coloured by language | the first 1 MB |

Office files show their content, not their exact layout: **Open** is there for that. A file that is cut says so; one that
is too big, damaged, locked with a password or not text says so. **Open** and **Show in Finder** are above every preview.

**Every file is untrusted**, since a project can come from anywhere:

- **In the main process** (`desktop/src/code/file-preview.ts`, `code:preview-file`): the page names a project by its id
  and a file by its path. The path is resolved inside the project, symlinks included, only an ordinary file is read, and
  never more of it than the limit above. Only the app's own windows can ask; a paired device has no way to this call.
- **Nothing in a file runs or loads anything.** PDFs are drawn on a canvas by PDF.js without scripts, forms or links that open;
  Office files are read as data into plain text, tables and pictures (`lib/documents/`), so macros, links to other
  servers and embedded objects are never touched; an SVG is only ever an `<img>`; HTML shows as its source; pictures a
  Markdown file points to on the web aren't loaded.
- **Office files are zips**, so what they unpack to is capped as well (40 MB of XML, 80 MB of pictures, 200 levels), and a
  file that breaks a limit is refused rather than read in part.
- The code for each kind loads the first time one is opened (`components/code/previews/`).

## Projects with several folders

A project can span more than one folder, for work that crosses repositories (an app and its API, a
library and the program that uses it). **Open folders…** opens a dialog where folders are added one at
a time with **Add a folder…** or dropped from Finder or Explorer; the first one is the main folder
(**Make main** changes it), and **Open** starts the project. **Add folders…** in the project's menu
(**⋯** next to its name) opens the same dialog to add more later; each extra folder has a remove button
in that menu. The folders are kept with the project in `code-projects.json`, so every later session in
that project has them all without opening them again.

- **Where paths come from.** The page never sends a path. Each folder picked in the native dialog
  (`code:pick-folder`) or dropped on the dialog is kept by the main process under a random id for that
  window, and `code:add-project` / `code:add-folder` take those ids (`folders`). A dropped folder's path
  comes from Electron for the real dropped file (`webUtils.getPathForFile` in the preload, sent on
  `code:stage-dropped`, which isn't in the page's call list). Each is checked to be a folder and not the
  home folder or a system folder before it gets an id. On a paired computer
  ([remote control](remote.md)) **Open folders…** asks in that computer's own dialog.

- **Paths.** Relative paths point into the main folder; files in the other folders are named by their
  full path (`locate` in `desktop/src/code/tools.ts` picks the folder that holds a file and refuses
  anything outside all of them). The agent's prompt lists the folders and says so.
- **Commands and git** start in the main folder; the agent `cd`s into another folder to run something
  there. With the sandbox on, commands may write in every folder of the project.
- **Instructions.** Each extra folder's `AGENTS.md` is added after the main folder's, and subfolder
  `AGENTS.md` files apply in every folder.
- **Checkpoints** cover every folder (`takeAll`, `restoreAll`, `diffSinceAll` in `snapshots.ts`), so
  rewind and **Changes** include the other folders, shown by full path.
- **Formatters and diagnostics** run per folder, with that folder's settings.
- Only the user changes the folders: `code:add-folder` and `code:remove-folder` are window-only calls,
  the folders come from the native dialog, and the same checks as for a project folder apply (not the
  home folder or a system folder, no folder inside another). A worktree session gets the same folders;
  an editing subagent's or helper's copy works only in its own copy.
- `ngtr` does not take extra folders yet.

## Opening in your editor

A project's menu in the Code sidebar has **Open in VS Code** (or another editor) for up to three editors installed on
this computer, so the project opens where you write code. The main process finds them (`desktop/src/code/editors.ts`):
on macOS by their app in `/Applications`, `~/Applications` or Setapp, elsewhere by their command on `PATH`.

| Editor | Command it looks for |
| --- | --- |
| VS Code, Cursor, Windsurf, VSCodium | `code`, `cursor`, `windsurf`, `codium` (these also open a file at a line) |
| Zed, Sublime Text | `zed`, `subl` |
| IntelliJ IDEA, WebStorm, PyCharm | `idea`, `webstorm`, `pycharm` |
| Xcode | macOS only |

- The page asks with `code:editors` (the list) and `code:open-editor` (`{ project, editor, path?, line? }`). It names
  the project by id; a path is resolved inside the project and refused outside it, and only the window can ask.
- The editor starts as its own program, outside the sandbox, the way you'd open it yourself. On Windows an editor's
  `.cmd` launcher runs through `cmd.exe` with its arguments quoted.

## When a folder moves

A project remembers its folders by full path. When one is moved, renamed or deleted outside the app, the project
stays in the list with **Folder missing** beside its name, and each session in it shows a bar naming the folder with
**Find folder…**. That opens the app's own folder dialog, starting at the closest folder that is still there; pick
where the folder is now and the project carries on with the same sessions, settings and approvals. A project named
after its folder takes the new folder's name. The project's menu has the same **Find …** item for each missing folder,
its main folder or one of its others.

- Until the main folder is found, the agent's tools are refused with a message telling the model to stop and ask you
  to find it, so a session tells you what happened instead of failing call after call.
- The new folder follows the same rules as opening one: it must be a folder, not your whole home folder or a system
  folder, not another project's folder, and not inside or holding another of the project's folders.
- Approvals of the project's hooks, MCP and references files are kept per file content: a file in the new folder
  that differs from the one you approved is asked about again. The project's terminal restarts there. Remembered **Always** approvals name exact paths, so those under the old
  path no longer apply.
- The page asks with `code:relocate-folder` (`{ project, folder? }`: without `folder`, the main folder). It names
  the project by id; the path comes only from the native dialog. Only the window can ask: not the agent host, not a
  paired device. `code:projects` lists each project's missing folders in `missing`.
- A session's own worktree isn't found this way: git keeps track of where it is (`git worktree repair` after moving
  one by hand).

## Starting without a folder

**Start without a folder** (on the empty Code screen and in the sidebar) is for a script, a small app
or a quick experiment when there is no project yet. The main process (`code:new-scratch`) makes a new
empty folder, `~/NeuralGTR Code/Untitled N` (`nextScratchName`), adds it as a project and opens a
session in it; the page never sends a path. It works like any other project: the same sandbox,
checkpoints and **Show in Finder**. It sits in the home folder, not in the app's own data folder,
because commands may not read that one (`PRIVATE_HOME_PATHS`). **Remove project** takes it off the
list and keeps its files.

## When a model answers with code

A model that isn't trained for agent tools (today's `gtr-1-9b-ft-chat` among them, since it only saw
`run_python`) may answer "make a website" with code to copy instead of writing files. The prompt
says to use `write_file` and `edit_file`. When a reply still shows a code block of 6 or more lines
and nothing was written since the user's message, the loop sends one note asking it to save the
files (`wantsFileNudge`, `FILE_NUDGE` in `web/src/lib/agent/loop.ts`). The note is stored as a user
item marked `auto` and shown as a small line, never as the user's own words. It is sent at most once
per user message and never in plan mode. It doesn't help `gtr-1-9b-ft-chat` (tested 2026-11-25: it
made no tool call even when asked directly, while the hosted Qwen3.5-35B wrote the file on its
first reply), so while a GTR model is picked the line under the message box says GTR isn't trained
to work on files yet and suggests another model (`agentReady` in `web/src/lib/agent/tools.ts`).
The real fix is training: v8 trains on about 900 NeuralGTR Code sessions built with this prompt
and these tools, each call really run (`neuralgtr/synthetic/codeagent.py`,
[model-versions.md](../models/model-versions.md#needed-changes)), and the `agent` eval suite checks
it writes files instead of pasting them ([evals.md](../models/evals.md)).

## Project instructions: AGENTS.md first

The agent **always reads `AGENTS.md` before doing anything else.** The app reads the project's
`AGENTS.md` fresh at the start of every message, puts it in the system prompt when the session starts, and the
prompt's first rule tells the agent to follow it (`web/src/lib/agent/prompt.ts`). A later edit reaches the agent
as a dated note ([Instruction updates](#instruction-updates)). Its rules win over the
agent's own habits, except where they would break the sandbox or the user's latest message.

Those habits, from the prompt: files and changes the agent didn't make are the user's work, so it
leaves them alone and never reverts them; it does what was asked and no more, and mentions anything
else it notices; it starts subagents only when the user asks; and its final answer leads with the
outcome (done, partly done, or blocked and why) before what it changed and how it checked.

`AGENTS.md` files in **subfolders** reach the model without it having to look for them: the first
time a tool touches a file or folder below one (`read_file`, `edit_file`, `write_file`, `multi_edit`,
`move_file`, `delete_file`, `list_dir`, `glob` or `grep` with a path), the app adds every `AGENTS.md`
between the project root and that path to the tool's result, outermost first
(`web/src/lib/agent/instructions.ts`, `nestedInstructions` in `desktop/src/code/skills.ts`). Each one
is added once per session (a new session shows the current text). Subagents get them too. Where a subfolder's rules and the root's differ, the deeper one wins for files
there. This works the same with any model, since it is plain text in a tool result. Only `AGENTS.md`
is read: other tools' instruction files are not.

**Your own instructions for one project** go in `.neuralgtr/AGENTS.local.md`: sent right after `AGENTS.md`
under a heading that says they are yours (they win where the two differ), for rules you don't want in the repo
(your branch names, a local database, how you like replies). Keep the file out of git (see
[The .neuralgtr folder](#the-neuralgtr-folder)). **Settings → Code → Instructions for every project** is the same
for all your projects. Neither file is read if it links out of the project. A folder linked to a NeuralGTR project
([web.md](web.md#projects)) also gets that project's instructions and memories, after your own instructions, in
sessions, automations and `ngtr` alike.

### Instruction updates

A session's system prompt keeps the instructions it started with: the project's `AGENTS.md`, your own
instructions, the list of skills, the MCP servers and what plugins add. When one of them changes while the
session is open, the prompt stays as it was and the next message is preceded by a note, dated to the minute in
UTC, that says what changed and that it replaces the prompt on those points
(`web/src/lib/agent/instruction-updates.ts`). The model sees that the rules moved and when, instead of a prompt
that is silently different, and the provider's prompt cache keeps matching.

| What changed | What the note carries |
| --- | --- |
| `AGENTS.md`, your instructions, plugins' text | A diff of the lines (`-` gone, `+` new). A rewrite whose diff passes 6,000 characters is sent whole (cut at 20,000). Added: the whole text. Removed: that it no longer applies. |
| Skills | New ones and ones described differently (name and description), and the names of ones that are gone. |
| MCP servers | The servers connected now, which are new and which are gone. |

Each change is told once: the session keeps what the model has been told, so the next message says nothing
unless something changed again. The note shows in the transcript as a folded line, **The instructions changed,
so the agent was told what changed**, that opens to the note. After a [compaction](#compaction) the history is
rewritten anyway, so the system prompt takes the current instructions and the notes start over. Subfolder
`AGENTS.md` files work as before (added to a tool result once per session).

## Prompts per model family

Code's system prompt (`lib/agent/prompt.ts`) is one shared prompt for every model, built the same way as the
chat's: who the model is comes first ([Model identity](web.md#model-identity)), then the job, how to work, and the
project's instructions. A family gets a note of its own after the identity block (`lib/models/family-prompts.ts`)
only when a probe shows a slip that family alone makes and the shared wording can't fix. A note can be limited to
Code (`where: "code"`) or to chats. Notes match the model's name, so a family's note also reaches it through the
user's own provider. Probed 2026-11-26 with gpt-oss, Gemma, Qwen and Mistral on the same tasks (fix a failing test,
rename across files, a patch, "which model are you?"):

| Slip | Fix |
| --- | --- |
| Asked which model it was, answered through tools (echo in a command, reading AGENTS.md); some answered they had no model identity | shared: identity first, and "a question you can answer from this prompt gets a direct answer, with no tool calls"; gpt-oss's note adds "never with a tool call" |
| Said it fixed a file or ran the tests without a tool call doing it | shared: "a change happens only through a tool call", "report only what your tool calls did" |
| Put another call's value in an argument (path `pytest -q`, 3 of 5 runs), committed unasked (1 of 2) | Mistral's note, Code only. Re-probed with it: no unasked commits, mixed arguments in 1 of 7 runs, and 2 of 7 still claimed a file they never wrote: Mistral Small 3.2 stays a weak tool user |

When a model ignores its system prompt whatever the wording, check the server's sampling before the prompt: the
hosted Qwen3.6 35B misquoted its name and dropped a secret word from the prompt until its server's DRY penalty
was turned off and its temperature set to Qwen's 0.7 ([hosting](../operations/hosting.md#more-open-models),
2026-11-26).

## The .neuralgtr folder

Everything NeuralGTR Code reads from a project, apart from `AGENTS.md`, lives in one `.neuralgtr/` folder at the
project root, and the same folder in your home holds your own versions for every project. It is plain files, so a
team commits the project's folder and everyone gets the same skills, commands, hooks and servers. None of it is
needed: the app makes the folder only when you save something there (a skill, for example).

| Path | In the project (`.neuralgtr/`) | In your home (`~/.neuralgtr/`) | Read by |
| --- | --- | --- | --- |
| `skills/<name>/SKILL.md` | The project's [skills](#skills-and-slash-commands) | Yours, in every project and in chats | `desktop/src/code/skills.ts` |
| `commands/<name>.md` | The project's [custom commands](#custom-commands) (blocks run once approved) | Yours, in every project | `skills.ts` |
| `agents/<name>.md` | The project's [custom agents](#custom-agents) (deny rules only) | Yours, in every project | `skills.ts`, `web/src/lib/agent/agents.ts` |
| `hooks.json` | The project's [hooks](#hooks), run once you approve the file | Yours (**Settings → Code → Your hooks**) | `hooks.ts` |
| `mcp.json` | The project's [MCP servers](#mcp-servers), started once you approve the file | (yours are in **Settings → Code**) | `mcp-host.ts` |
| `AGENTS.local.md` | Your own instructions for this project, not for the repo | (yours are in **Settings → Code**) | `tools.ts` |
| `references.json` | The project's [references](#references), used once you approve the file | Yours, in every project | `references.ts` |

Files shared with other tools are read too, so a project doesn't need two copies: `AGENTS.md` at the root,
`.mcp.json` at the root (merged with `.neuralgtr/mcp.json`, which wins on a name), and `.agents/skills/`,
`.agents/commands/` and `~/.agents/skills/`. Other tools' own folders are not read.

What the app keeps for itself (sessions, checkpoints, approvals, "Allow for this project" rules, your MCP
secrets) is never written into the project: it stays in the app's storage and data folder, so a repo can't
grant itself permissions. Files in `.neuralgtr/` that make the app run something (`hooks.json`, `mcp.json`) still
need your approval of their exact text, and the agent editing one makes the app ask again. So does
`references.json`, which points the agent at folders outside the project.

To keep your own files out of a shared repo, add this to the project's `.gitignore`:

```gitignore
.neuralgtr/*.local.*
```

## Project map

When a session starts, the agent gets a short **map of the project** in its system prompt: the files the rest of the
code uses most, each with its main functions, classes and types as `line: text`. It knows where things live before it
searches, so it reads the right file sooner and makes fewer wrong guesses in a large repository, which helps small and
local models most. Subagents get the same map.

How it is made (`desktop/src/code/project-map.ts`, on your computer, in the app's main process or in `ngtr`):

- **Files:** the project's files as git sees them (ignored ones left out), in the languages `outline` reads (TypeScript
  and JavaScript, Python, Go, Rust, Java, Kotlin, C#, Swift, Ruby, C and C++, PHP, shell, SQL), up to 5,000 files of at
  most 256 KB. Vendored, built and generated files, fixtures, links and anything whose folder leads out of the project
  are skipped. Test files count as users of the code but aren't listed.
- **Declarations:** `outline`'s line patterns per language; a `const` inside a function is a local helper and left out.
- **Ranking:** a file that names a declaration of another file links to it, weighted by how telling the name is (a
  compound name like `loadSessionStore` counts far more than a plain word like `title`, and a name most files use
  counts less). A PageRank over those links, tilted toward the files with uncommitted changes (what you're working
  on), ranks the files and then each declaration by the rank its users pass it.
- **Size:** the best declarations that fit in about 6,000 characters (about 1,500 tokens), grouped by file.

The map is made at the session's first message and kept until a [compaction](#compaction), so the system prompt stays
the same between messages and the provider's prompt cache keeps matching; a later message doesn't see files added since
in the map (the agent's search tools do). Each file's declarations are kept in memory while its size and time are
unchanged, so a second session on the same project starts faster. Turn it off in **Settings → Code → Project map**.

## Mentions

Type `@` in the Code composer to point the agent at something without it having to look: a menu above the box lists
the project's [references](#references) by name, then its folders and files, best match first (the file name starting
with what you typed, then containing it, then the path, then its letters in order; `lib/agent/mentions.ts`).
Arrows move, **Tab** or **Enter** picks, **Esc** closes. A picked folder keeps the menu open inside it. With nothing to
offer, the menu says so: the project has no files yet (a new project started without a folder), or nothing matches what
you typed.

| You type | The message gets |
| --- | --- |
| `@src/app.ts` | the file's numbered lines, attached |
| `@src/app.ts#20-45`, `@src/app.ts#L37-42`, `@src/app.ts#L12` | only those lines |
| `@src/` | the folder's entries |
| `@docs` (a reference's name) | a note to read what the message needs from that reference |

- Files are read when the message is sent, by the agent host through the same `read_file` and `list_dir` as the
  agent (inside the project only, never hooks), and attached, so the agent starts with them instead of spending a
  step reading. A file that can't be read (binary, over 2 MB) shows why, and the message still goes; an `@word` that
  isn't a file (`@here`) stays text, and an e-mail address is never a mention. A path with a space is written
  `@my\ file.txt`.
- The list comes from `git ls-files` (tracked and untracked files, minus ignored ones), or a walk that skips build
  folders where the project isn't a repository: `code:files` (`desktop/src/code/project-files.ts`), read again each
  time the menu opens. A paired device with full control lists files too ([remote.md](remote.md)); references
  aren't offered there, since a project's list may need approval on the computer first.
- [`ngtr`](#ngtr) uses the same syntax and matching, and also attaches pictures.
- A picture you paste or attach is named in the text too, `@pasted-image-1.png`, so you can say which one you mean
  ([Images in a message](web.md#images-in-a-message)); numbers go on through the session. `ngtr` does the same.

## References

References are folders and git repositories outside the project that the agent may read: your product's docs, a
library's source, another service's API. List them by name in `.neuralgtr/references.json` (the project's) or
`~/.neuralgtr/references.json` (yours, in every project):

```json
{
  "docs": { "source": "../product-docs", "use": "How features should behave; check here before changing billing" },
  "effect": { "source": "Effect-TS/effect", "use": "The Effect library's source, for its APIs" },
  "api": "https://git.example.com/team/api.git"
}
```

| Source | Read from |
| --- | --- |
| A folder (`./`, `../`, `/` or `~/`) | The folder itself; relative paths start at the project (or your home, for your file). Never a home, system or private folder (`~/.ssh` and the others computer access protects) |
| `owner/repo` | `https://github.com/owner/repo.git`, cloned |
| An `https://` git URL | That repository, cloned (no user name or password in the URL) |

- **What the agent sees.** The system prompt lists each reference with its name, source and `use` line, and the
  `reference` tool reads them: with only a name, the top folder; with `path`, a folder's entries or a file's
  numbered lines; with `pattern`, matching lines under a path (it skips `.git`, dependencies and builds). It only
  reads: nothing in a reference can be edited or run. Subagents get the tool and the list too.
- **`@name` in a message** attaches that reference: a note telling the agent to read what the message needs from it.
- **Repositories** are cloned shallowly (one commit, no tags, no submodules, no hooks, `https://` only, never a
  password prompt) into the app's data folder (`references/` under **Application Support/NeuralGTR** on macOS,
  `%APPDATA%\NeuralGTR` on Windows, `~/.config/NeuralGTR` on Linux), on first use. A clone more than a day old is
  refreshed when the agent next reads it; if that fails, it reads the copy it has, with a note saying from when.
- **Approval.** Yours is used as it is. The project's file is used only once you approve its exact text in a native
  dialog that lists every folder and repository (a worktree session shares its project's approval, and `../docs` stays the folder beside the project); a changed file
  asks again. A problem with either file shows once in the session, and never stops the turn.
- **In `ngtr`** your file works the same; a project's file isn't used, because only the app's dialog can approve it.

Code: `desktop/src/code/references.ts` (parsing, clones, the tool), the `code:references` call in `host.ts` and
`local-calls.ts`, and `web/src/lib/agent/prompt.ts` (the list and `@name`).

## Skills and slash commands

Type **/** in the composer for a menu of skills and commands; arrows move, **Tab** (or **Enter**) picks,
**Esc** closes. Every command ends as plain text the agent gets (the transcript shows what you typed), so
they work with any model (`web/src/lib/agent/commands.ts`).

**Skills** are instructions for a kind of task. The app ships some, projects and you add your own, and
they are all the same thing: one list in the menu and in the system prompt, the agent loads one with the
**`skill`** tool when a task fits, `/name task` runs one directly, and a project's or your own skill of the
same name replaces a built-in. [MCP servers](#skills-from-mcp-servers) can offer skills too. Any skill can be turned off (**Inspector → Skills** or **Settings →
Skills**; kept on this device, `lib/agent/skill-settings.ts`): it leaves the menu and the prompt, and the
`skill` tool won't load it.

| Built-in skill | What it does |
| --- | --- |
| `/init` | Writes (or improves) the project's `AGENTS.md` after exploring it. |
| `/review [what]` | Reviews the uncommitted changes, a commit, a branch (against its base) or a pull request (`gh pr diff`): reads the changed files in full, checks each finding before reporting it, and lists them by severity with `path:line`; changes nothing. |
| `/test [which]` | Runs the tests and fixes what fails. |
| `/fix [bug]` | Finds and fixes a bug (or, alone, whatever the project's checks report). |
| `/explain [what]` | Explains part of the code; changes nothing. |
| `/commit [message]` | Commits the changes with `git_commit` (still asked), in the style of `git_log`. |
| `/fix-ci [PR]` | Reads the failing CI checks of this branch or a pull request (`gh pr checks`, `gh run view --log-failed`), reproduces them with the workflow's own commands and fixes the code, never the check. Doesn't commit or push unless told to. |
| `/resolve-conflicts` | Resolves the conflicts of a merge, rebase or cherry-pick in progress ([merge conflicts](#merge-conflicts)): keeps both sides' intent, asks when they really disagree, runs the checks, then finishes the operation. Never aborts without asking. |
| `/pr [what]` | Pushes the branch and opens a pull request with the GitHub CLI (`gh pr create`), titled and described from the branch's changes and the project's template; makes a branch first when on the default one. The push and `gh` are commands, asked as your mode asks; without `gh` it gives the push's compare address. Never merges. |
| `/create-skill [what for]` | The agent writes a new skill for the project (`.neuralgtr/skills/<name>/SKILL.md`), asking what it is for if you didn't say. |
| `/browser [task]` | Does a task in your own Chrome through the [browser extension](browser-extension.md) (paired in **Settings → Code → Browser extension**). Plain asking works too: the `user_browser_*` tools are offered whenever a browser is paired. |

| App command | What it does |
| --- | --- |
| `/plan [task]` | Switches to **Plan** mode, and starts the task if one follows. |
| `/compact` | Folds the work so far into a [checkpoint](#compaction) now. |
| `/goal <objective>` | Keeps working across turns until the goal is met ([goal mode](#goal-mode)). |
| `/ask`, `/auto-edit`, `/full-auto` | Switches the permission mode. |
| `/new` | Starts a new session in the same project. |
| `/btw [question]` | Asks a [side question](#side-questions-in-code), also while the agent works; not added to the session. |
| `/skills` | Opens **Inspector → Skills**. |
| `/import-skill` | Imports a skill (a `.zip` or a folder with a `SKILL.md`) into the project. |
| `/export-skill name` | Exports a skill as a `.zip`. |

Your own skills are folders with a `SKILL.md`: front matter with `name` and `description`, then the
instructions, plus any files the skill needs (templates, references, scripts). They are read from
`.agents/skills/` and `.neuralgtr/skills/` in the project and from `~/.neuralgtr/skills/` and
`~/.agents/skills/` in your home folder; the project's win on a name clash
(`desktop/src/code/skills.ts`). Your home-folder skills work in chats too
([Skills in chats](web.md#skills)).

```markdown
---
name: release
description: Cut a release: bump the version, update CHANGELOG.md, tag it.
---
1. Read CHANGELOG.md and the commits since the last tag (git_log).
2. ...
```

The system prompt lists each skill's name and description; the `skill` tool is offered only when there
are skills, in every mode and to subagents; `skill` with `file` reads one of the skill's own files. Skills
and commands are read again at every message and whenever the menu opens, so new ones show without a
restart. Only those folders are read, and a file that links out of its folder is skipped.

**Managing skills.** **Inspector → Skills** (`components/code/skills-panel.tsx`) lists the project's,
yours and the built-ins, each with an on/off switch: **New skill** (with a box to have AI write it on the
session's model, [Writing a skill with AI](web.md#skills)), **Edit** (editing a built-in saves your
own copy that replaces it), **Delete**, **Export** (a `.zip`, saved where you pick in a native dialog) and
**Import .zip** / **Import folder**, into this project (`.neuralgtr/skills`) or all your projects
(`~/.neuralgtr/skills`). **Settings → Skills** does the same for your own skills outside a project. The
page never names a path: import and export go through the main process's native dialogs, an archive is
checked before anything is written (no absolute paths, no `..`, at most 200 files and 5 MB, a `SKILL.md`
required, an existing name refused), and delete only removes a folder directly inside a skills folder
(`desktop/src/code/zip.ts`, `skills.ts`).

### Skill catalogs

A team or project can publish its skills as a **catalog**: an `index.json` at an `https://` address that
lists skills as zips. Add one in **Settings → Skills → Skill catalogs**; its skills go into your own
skills folder (`~/.neuralgtr/skills`), so they work in chats and every project
(`desktop/src/code/skill-catalogs.ts`).

```json
{
  "name": "Acme skills",
  "version": "2026.11.2",
  "skills": [
    { "name": "release", "description": "Cut a release.", "url": "release.zip", "sha256": "<64 hex characters>" }
  ]
}
```

- **Approval.** Nothing is installed until you approve, in the app's own dialog, the catalog's address,
  version and the skills it lists. The approval covers that exact index (every skill's name, zip address
  and SHA-256), so a changed skill is asked about again even under the same version.
- **Refreshing.** Catalogs are checked once a day in the background. An update found then is not
  installed: it shows as waiting, and **Review update** asks you. **Refresh** checks now.
- **Checks.** Only `https://` on the public internet. The address is resolved when the app connects, so a
  name can't pass the check and then reach this computer or the local network. Redirects are checked the
  same way (`desktop/src/net-guard.ts`). The index can be 1 MB at most, with 100 skills; each zip can be
  5 MB, must match its SHA-256 and holds one skill of the listed name (the same archive checks as
  **Import .zip**).
- **Your skills stay yours.** A catalog never overwrites a skill it didn't install (that skill is left as
  it is and named in the catalog's status). It removes only its own skills: ones it no longer lists, or
  all of them when you remove the catalog. If a download fails, the old copy stays and the next refresh
  tries again. A small `.catalog.json` in each installed skill's folder records where it came from.
- Only the window can add, refresh or remove a catalog. The agent and paired devices can't.

### Custom commands

A custom command is a Markdown file whose body is the prompt: `.neuralgtr/commands/<name>.md` or
`.agents/commands/<name>.md` in the project, and `~/.neuralgtr/commands/<name>.md` for your own in every
project. A skill's or app command's name wins. The desktop app and `ngtr` fill it in and run it the same way
(`code:command-run`, `runCommandFile` in `desktop/src/code/skills.ts`; `ngtr` answers it in `local-calls.ts`):

```markdown
---
description: Review a file for one concern
agent: reviewer
model: claude-sonnet-x#deep
subagent: true
---
Review $1 for $2. Its recent history:

!`git log --oneline -5 -- $1`
```

- **Arguments:** `$ARGUMENTS` is everything typed after the command; `$1`, `$2`… are its words, quotes grouping
  words (`/review api.ts "slow queries"`), and the highest one used takes the rest. With no placeholder, what you
  typed is added at the end.
- **`` !`command` `` blocks** put the command's output into the prompt. They run like the agent's commands (in the
  [sandbox](#turning-the-sandbox-on-or-off) when it is on, in the project folder), one at a time, at most 10, each stopped after 60 s.
  An argument inside a block is always one quoted shell word, so it can't add a command (on Windows, in cmd.exe's
  double quotes: one with `"`, `%`, `!` or a line break is refused, and trailing backslashes are doubled so a path
  like `C:\dir\` stays one argument). A **project's** command with blocks runs only once you approve its text in a
  native dialog (per command, asked again when it changes; **Don't run** holds until the app quits; `trust.ts`); your
  own run as they are. `ngtr` has no such dialog, so it refuses a project's command that has blocks, with the reason,
  and runs your own; the front matter works there as in the app.
- **Front matter:** `description:` shows in the menu. `agent:` runs this message as that [main agent](#custom-agents);
  `model:` on that model (a [variant](#model-variants) allowed, winning over the agent's). Neither changes the
  session's own. `subagent: true` sends the prompt to a background [subagent](#subagents-in-the-background) instead
  (`agent:` names it, `model:` is its), which reports back when it ends; with subagents off it runs in the session.

## Formatters

When a file tool (`write_file`, `edit_file`, `multi_edit`) writes a file, the project's own formatter
runs on that file (`desktop/src/code/format.ts`), so the agent's code matches the project without a hook:

| Files | Formatter | Runs when |
| --- | --- | --- |
| JS, TS, JSON, CSS, Markdown, HTML, YAML, Vue, Svelte | Prettier | the project has a Prettier config (`.prettierrc*`, `prettier.config.*`, a `prettier` key in `package.json`) and Prettier in its own `node_modules` |
| Python | Ruff (`ruff format`) | `ruff.toml`, `.ruff.toml` or `[tool.ruff]` in `pyproject.toml`; Ruff from the project's `.venv` or the PATH |
| Go | `gofmt -w` | `gofmt` is installed |
| Rust | `rustfmt` with the crate's edition | a `Cargo.toml` at the root and `rustfmt` installed |

It runs like the agent's commands (in the sandbox without network when the project has it on), for at most 20 seconds. When it changed the file, the tool
result tells the agent to read it again before editing the same lines, and the diff shows what is on
disk; when it fails (a syntax error, say), its message is added to the result and the edit stays as
written. In an [automation](#what-a-run-starts-by-itself) it runs only with the sandbox on. **Settings → Code → Format after edits** turns it off; a formatter of your own still goes in a
[hook](#hooks).

## Diagnostics after edits

After a file tool writes a file (and the formatter ran), the project's language server checks it, and its errors
and warnings are added to the tool result, so the agent sees a type error in the same step instead of at the next
build (`desktop/src/code/lsp.ts`):

| Files | Language server | Used when |
| --- | --- | --- |
| JS, TS | `typescript-language-server` | the project has a `package.json` or `tsconfig.json` |
| Python | `basedpyright`, `pyright` or `pylsp` (first found) | always, when one is installed |
| Rust | `rust-analyzer` | a `Cargo.toml` at the root |
| Go | `gopls` | a `go.mod` at the root |
| C, C++ | `clangd` | when installed |

The project's own copy is preferred (`node_modules/.bin`, `.venv`), then the command `PATH`. Nothing is installed:
no server means no check. One server per project and language starts on the first edit and stays for later ones
(the first check waits up to 20 seconds while it loads the project, later ones 6), and stops after 10 idle minutes
or when the app quits. It runs like the agent's commands (command environment, in the sandbox
when the project has it on). A server that won't start isn't tried again for 5 minutes, and a check that fails
never fails the edit.

The note lists at most 20 problems, errors first, as `line:column severity: message (code)`; hints and
information are left out. In an [automation](#what-a-run-starts-by-itself) files are checked only with the sandbox on.
**Settings → Code → Check after edits** turns it off.

## Hooks

Hooks run a command at fixed points of the agent's work: lint every file it edits, block a
command, run the tests before it says it is done (`desktop/src/code/hooks.ts`, run by `host.ts`).

| Event | When | Exit code 2 | Other non-zero exit |
| --- | --- | --- | --- |
| `before_tool` | before a matching tool call | blocks the call; the hook's output is the tool result | the call runs; the output is added to its result |
| `after_tool` | after a matching tool call | the output is added to the result | the output is added to the result |
| `turn_end` | when the agent ends its turn | the output goes back to the agent, which goes on (at most 3 times per message) | shown in the transcript |

Exit 0 is silent. Hooks come from two files, read fresh before every call:

- **Yours:** `~/.neuralgtr/hooks.json`, edited in **Settings → Code → Your hooks** (with examples), used in
  every project.
- **The project's:** `.neuralgtr/hooks.json`. It comes with the repo, so its hooks run only after you approve
  that exact file in a native dialog (the main process remembers the file's hash per project; a changed file is
  asked about again, and **Don't run** holds until the app quits). **Inspector → Project → Hooks** shows them and
  **Ask again before they run** forgets the approval; once the file was changed or removed it is **Forget the approval**
  ([automations wait](#what-a-run-starts-by-itself) until then). Removing a project forgets everything approved for it.

```json
{
  "hooks": [
    { "event": "after_tool", "tools": ["edit_file", "write_file", "multi_edit"], "command": "npx --no-install eslint \"$NEURALGTR_FILE\"" },
    { "event": "before_tool", "tools": ["git_*"], "command": "test \"$(git branch --show-current)\" != main || { echo 'Not on main.' >&2; exit 2; }" },
    { "event": "turn_end", "command": "npm test --silent", "timeout": 300 }
  ]
}
```

`tools` lists tool names (`*` wildcards; every tool when left out); `timeout` is in seconds (60 by default,
600 at most); at most 30 hooks per file. A hook gets the call as JSON on stdin (`event`, `tool`, `args`, and
`result` after a tool or the agent's last `reply` at turn end) and `$NEURALGTR_TOOL`, `$NEURALGTR_FILE` (the
path the call is about), `$NEURALGTR_FILE_ABS` and `$NEURALGTR_PROJECT_DIR`. After a formatter changed the
file, the diff shows what is on disk. Hooks run like the agent's commands: in the project folder, with the
command environment (no app secrets), in the sandbox with the project's network setting when it is on. They don't run for
computer-access tools, and **Settings → Code → Hooks** turns them all off. They do run for
[MCP tools](#mcp-servers) (`tools: ["mcp__*"]` matches all of them).

## Plugins

A plugin is a folder with a `plugin.json`: typed hooks in the agent loop, themes for the app, and slots (a button
over Code's box, a `/` command, text or a [panel](#panels) of its own in the Inspector or Settings). Unlike [hooks](#hooks) it runs no commands: its hooks are JavaScript run
in QuickJS (the engine [Code mode](#code-mode) uses), with no files, network, processes or timers, 500 ms and 32 MB
per call (`desktop/src/code/plugins.ts` reads and checks them, `web/src/lib/agent/plugins.ts` runs them).

- **Yours:** `~/.neuralgtr/plugins/<name>/`, in every project. Put a folder there yourself, or
  [install one](#installing-plugins) from npm or Git.
- **The project's:** `.neuralgtr/plugins/<name>/`, from the repo.

Every plugin, yours too, is turned on only after you approve it in a native dialog that lists what it adds; the
main process remembers the hash of its `plugin.json`, hooks file and panels' pages, so a changed plugin is asked about
again. **Settings → Code → Plugins** lists yours with what each adds, where it is from, **Review and turn on…** and
**Turn off**; **Inspector → Project** lists the project's.

```json
{
  "name": "Team tools",
  "version": "1.0.0",
  "description": "Our theme, a review button and a deploy runbook.",
  "hooks": "hooks.js",
  "themes": [{ "id": "night", "name": "Night", "base": "dark", "colors": { "background": "#101018", "accent": "#7c8cff" } }],
  "slots": [
    { "slot": "composer", "label": "Review", "prompt": "Review the changes in this branch." },
    { "slot": "command", "name": "standup", "description": "What changed since yesterday", "prompt": "Summarize yesterday's commits for $ARGUMENTS." },
    { "slot": "inspector", "title": "Runbook", "markdown": "# Deploys\nRun `make deploy` from main." },
    { "slot": "panel", "id": "checklist", "title": "Release checklist", "file": "checklist.html", "place": "inspector" }
  ]
}
```

Unknown keys are refused. `hooks` names a `.js` file in the plugin's folder (200 KB at most). A theme sets any of
the app's color tokens (`background`, `foreground`, `sidebar`, `surface`, `hover`, `border`, `muted`, `accent`,
`accent-foreground`, `accent-ink`, `accent-soft`, `danger`, `code`, `backdrop`) to a hex, `rgb()` or `hsl()`
color, on a light or dark base; approved themes of your own plugins show under **Settings → Appearance**, after the [built-in ones](web.md#themes); a project's don't, as the theme is the whole app's. At most 10 themes
and 20 slots per plugin, 5 of them panels.

A `command` shows in the `/` menu as `/<plugin's folder>:<name>`, so it can't pass for one of yours, and sends its
prompt with the same placeholders as a [custom command](#custom-commands). It can't have `` !`…` `` blocks: a plugin runs
no commands.

The hooks file defines functions named after the hook points; each gets the event and may answer:

| Point | Gets | May answer |
| --- | --- | --- |
| `systemPrompt` | `{ project, mode }` | text (or `{ text }`) added to the agent's instructions for the turn |
| `beforeTool` | `{ tool, args }`, after the call was approved | `{ block: "why" }` to stop it (the agent sees why), or `{ note }` |
| `afterTool` | `{ tool, args, output, failed }` | `{ note }` added to the result |
| `turnEnd` | `{ reply }` | `{ feedback }` sends the agent back to work, like a `turn_end` hook that exits 2 |
| `sessionStart` | `{ project, mode, model }`, when a session's first turn starts | `{ context }` kept with the session and added to its instructions every turn |
| `permission` | `{ tool, args, mode }`, when a call needs your approval, before you are asked | `{ deny: "why" }` refuses it without asking (the agent sees why), or `{ note }` shown in the question |
| `modelRequest` | `{ model, step, tools, messages }` (names and counts, not the messages), before each model request | `{ temperature }` (0–2), `{ top_p }` (0–1) or `{ max_tokens }` (1–32768) for that request; nothing else |

```js
function beforeTool({ tool, args }) {
  if (tool === "run_command" && /\bnpm publish\b/.test(args.command)) return { block: "Publishing goes through CI." };
}
```

A hook can't change a call's arguments or approve anything, so it can only make the agent more careful: `permission`
has `deny` and no "allow" on purpose, and `modelRequest` can only set those three numbers in their ranges. An answer
of the wrong shape, an error or a hook that runs too long is shown as a note and skipped; texts are cut at 4000
characters. Automations use only plugins already approved.

### Installing plugins

Type a package or an address in **Settings → Code → Plugins** and press **Install…**, or run `ngtr plugins add <it>`:

| Source | Installs |
| --- | --- |
| `name`, `@scope/name` | The newest version on npm |
| `name@1.2.3` | That version. Ranges (`^1.2`) are refused: a plugin is always at one exact version |
| `owner/repo`, `https://…/repo.git` | The default branch's newest commit (GitHub, or any `https://` Git address) |
| `owner/repo#ref` | That branch, tag or commit |

- **Pinned.** From npm, the archive must match the SHA-512 integrity hash npm lists for the version; without one nothing is
  installed. From Git, exactly one commit is fetched. The version and hash, or the commit, are in the question, and
  kept in `.source.json` in the plugin's folder.
- **Nothing in it runs.** No install scripts, dependencies, git hooks or submodules. The package or repository is read
  without being unpacked or checked out, and only `plugin.json` and the files it names are written: exactly what
  the approval's hash covers.
- **Asked first.** Everything is fetched and checked in memory, then a native dialog (in `ngtr`, a question in the
  terminal) shows what the plugin adds and where it is from. **Install and turn on** writes it and turns it on; no
  leaves nothing behind.
- **Updates only when you ask.** **Check for updates** asks npm or the repository; **Update to …** shows the same question
  again, and the old version stays until you say yes. A plugin installed at a commit stays there.
- **Remove…** asks, then deletes the folder, the approval and what its panels kept. A folder you made yourself is never
  replaced or deleted.
- Only the app's window can do this: not the agent, a page or a paired device. npm packages come from the public registry only.

The code is `desktop/src/code/plugin-install.ts` (shared by the app and `ngtr`) and `tar.ts`.

### Panels

A panel is an HTML file of the plugin, everything in it (1 MB at most), shown in the Inspector's **Overview** tab
or, with `"place": "settings"`, under the plugin in Settings. It runs in the frame [MCP apps](#mcp-apps) run in, with the plugin's name
over it, and has less: **no network at all**, no files, no tools, and no access to NeuralGTR's page, storage or calls.

It speaks the MCP Apps protocol (JSON-RPC over `postMessage`), so the extension's own library works. It may:

- read the theme's colors, the language and the project's name (`ui/initialize`, then `ui/notifications/tool-input`);
- keep one JSON value of up to 100,000 characters, per project: call the tool `save_state` with `{ "state": … }`, and find it in
  `structuredContent.state` of `ui/notifications/tool-result` when it starts again. It stays on this computer
  (`web/src/lib/desktop/plugin-panels.ts`);
- set its height (`ui/notifications/size-changed`), and ask to open a link or, in a session, to send a message as you
  (`ui/open-link`, `ui/message`); you see all of it and say yes first.

```html
<ul id="list"></ul>
<script>
  let id = 0;
  const send = (m) => parent.postMessage({ jsonrpc: "2.0", ...m }, "*");
  addEventListener("message", ({ data }) => {
    if (data.id === 1) send({ method: "ui/notifications/initialized" });
    if (data.method === "ui/notifications/tool-result") show(data.params.structuredContent.state ?? []);
  });
  send({ id: ++id, method: "ui/initialize", params: { protocolVersion: "2026-01-26", appInfo: { name: "checklist", version: "1" }, appCapabilities: {} } });
  function show(done) {
    list.replaceChildren(...["Tests pass", "Notes written"].map((text, i) => {
      const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: done.includes(i) });
      box.onchange = () => {
        done = box.checked ? [...done, i] : done.filter((x) => x !== i);
        send({ id: ++id, method: "tools/call", params: { name: "save_state", arguments: { state: done } } });
      };
      const row = document.createElement("li");
      row.append(box, " ", text);
      return row;
    }));
  }
</script>
```

### Plugins in ngtr

The same folders and the same hooks (run in QuickJS in `ngtr`'s own process), and plugins' `/` commands. A plugin that isn't on
yet is asked about when a turn starts: a card in the full-screen interface, a line in `--plain`; with `-p`,
`--no-input` or `ngtr host` only plugins turned on before are used. `ngtr` keeps its own approvals (the same hash,
in its state folder), so a changed plugin is asked about again. Themes, buttons and panels
are the app's and don't apply in a terminal.

| Command | What it does |
| --- | --- |
| `ngtr plugins` | Lists the plugins found for this folder, yours and the project's, and whether each is on. |
| `ngtr plugins add <source>` | [Installs one](#installing-plugins) from npm or Git, after a question. |
| `ngtr plugins update [name]` | Updates one, or every installed one, after a question each. |
| `ngtr plugins remove <name>` | Removes an installed one, after a question. |
| `ngtr plugins off <name>` | Turns one off again; it is asked about the next time. |
| `ngtr --no-plugins` | Runs without loading any plugin. |

## MCP servers

**MCP** (Model Context Protocol) servers give the agent tools from other apps: a database, an issue tracker, a
browser, docs. NeuralGTR Code has its own small MCP client (`desktop/src/code/mcp.ts`, [two protocol versions](#mcp-protocol-versions)): it
starts or connects to each server, lists its tools and calls them, over **stdio** (a local program) or
**Streamable HTTP** (a remote URL; JSON or event-stream replies, session ids). `mcp-host.ts` decides which servers
a project gets and how they run.

- **Yours:** **Settings → Code → Your MCP servers** (with examples), used in every project. Saved in the app's data
  folder (`mcp-servers.json`); the values of `env` and `headers` (tokens, keys) are encrypted with the system
  keychain (Electron `safeStorage`) and never sent back to the page, which sees only their names. A name on its
  own line keeps its saved value.
- **The project's:** `.neuralgtr/mcp.json` and `.mcp.json` at the project root, both the common `mcpServers` shape
  (`.neuralgtr/mcp.json` wins on a name; at most 20 servers in all). They come with the repo, so their servers
  start only after you approve those exact files in a native dialog, like [hooks](#hooks); a changed file is asked
  about again. A worktree goes by the project's approval of the same files. A problem in either file (bad JSON, a bad server) is shown in **Inspector → Project** and starts
  none of the project's servers. Where a name is in yours and the project's, yours wins.

```json
{
  "mcpServers": {
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] },
    "tracker": { "type": "http", "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer TOKEN" } }
  }
}
```

How they run:

- **Local servers** start in the project folder under the sandbox with their own policy (`mcpPolicy` in
  `rules.ts`): they read what a command may read (never `~/.ssh`, the keychains, browser profiles, …), may use
  the network (most fetch a package or call an API), and write only in the project, temp folders and package
  caches (`~/.npm`, `~/.cache`, …). Their environment is the command environment (no app secrets) plus their own
  `env`.
- **Remote servers** are reached from the main process over `http(s)` only, with no user name or password in the
  URL and no redirects.
- Servers start with the first message of a session and are reused; one that fails to start is reported once in
  the transcript and the others still work. **Inspector → Project → MCP servers** lists them, with **Restart
  servers** and **Ask again before they start**.

- **Reconnected when gone:** when a local server's program has ended, or a remote one no longer knows the session (it
  restarted, or the session expired), the call starts it again and goes on, once (`callReconnecting` in `mcp.ts`; `ngtr`
  too). A call that had already reached the server is sent again only when its tool just reads; otherwise the model is
  told that it may have run, and its next call uses the new connection.
- **Remote servers of yours share one connection** across every project, session and chat; local servers and a
  project's servers run once per project (local ones start in its folder).

The model sees each tool as `mcp__<server>__<tool>` (at most 64 characters), with the server's description and
input schema. Tools the server marks as only reading (`readOnlyHint`) run without asking and are the only ones
offered in plan mode; others are asked about unless the session is in **Full auto**, and **Always** allows that
tool for the project. Subagents get no MCP tools. The prompt tells the agent that what a server returns is data,
not instructions. **Settings → Code → MCP servers** turns them all off.

### MCP protocol versions

The client speaks the current protocol, `2026-07-28`, where every request stands on its own, and the one before it with a
handshake, `2025-06-18` (`mcp.ts`, `mcp-modern.ts`):

- It asks each server with `server/discover` which one it speaks. An error, or no answer within 2 seconds, means the older
  handshake; when neither side has a version in common, the server's own error is shown.
- With a current server over HTTP, each request also names its method, its tool or resource and the arguments the tool
  marks (`x-mcp-header`) in headers. A tool that marks them wrongly is left out, as the protocol asks.
- A current server asks for [input](#input-forms-from-mcp-servers) by answering the call with the form; the call is sent
  again with what you filled in, at most five times in a row.
- Changes come through `subscriptions/listen` with a current server, and `resources/subscribe` (with the event stream over
  HTTP) with an older one. Only [automations](#automations-started-by-an-mcp-server) listen.

### Signing in to MCP servers

A remote server that needs an account answers `401` until you sign in (OAuth, as the MCP spec asks of clients;
`desktop/src/code/mcp-auth.ts`, the flow in `mcp-oauth.ts`, rules in `mcp-auth-rules.ts`). The transcript and **Inspector → Project** then say it
needs a sign-in, and **Sign in** appears next to it there and in **Settings → Code → Your MCP servers** (a saved
server only: the app reads the address from what is saved, never from the page).

1. The app reads the server's protected resource metadata (RFC 9728: the address in its `WWW-Authenticate` header,
   else `/.well-known/oauth-protected-resource`), then its authorization server's metadata (RFC 8414 or OpenID
   discovery). Servers from before that (protocol `2025-03-26`) use their own origin's `/authorize`, `/token` and
   `/register`.
2. It registers itself as a public client (RFC 7591), listens on a random loopback port, and opens the server's
   sign-in page in your browser with PKCE (S256) and the server named as the `resource` (RFC 8707).
3. The code the browser brings back is traded for tokens, which are kept encrypted with the system keychain in
   `mcp-auth.json` in the app's data folder, one sign-in per server address, never sent to the page.

Every request carries the token; one that has expired is refreshed first, and a `401` is tried once more after a
refresh. A refused refresh token is dropped, and the server asks for a sign-in again. **Sign out** forgets it. All
addresses from a server's metadata must be HTTPS (plain HTTP only on this computer), with no redirects. A token you
put in the server's `Authorization` header wins over a sign-in.

### Input forms from MCP servers

A server may ask you for something while one of its tools runs (elicitation: "Which project?", "Confirm the
booking"). The app offers this to servers (`capabilities.elicitation`) and shows the form in the app window
(`components/chat/mcp-form-dialog.tsx`), naming the server, with **Send** and **Decline**:

- Only the flat forms the protocol defines: text (with email, URL and date formats, lengths and choices), numbers
  and yes/no, at most 20 fields. A server that sends anything else is declined; the form shown is exactly what is
  sent.
- What you send is checked again in the main process against the server's form (`checkFormAnswer` in `mcp.ts`).
- With no window open, during an [automation](#automations) run, or after 10 minutes, the form is declined or
  cancelled, and the tool goes on with that answer.

### MCP resources

A server that offers resources (files, documents, records) gets two read-only tools next to its own:
`mcp__<server>__list_resources` and `mcp__<server>__read_resource` (by URI). They run without asking, in plan
mode too, and in chats. Text comes back as text, an image as an image, and other binary parts are named with their
size.

### Skills from MCP servers

A connected server can offer [skills](#skills-and-slash-commands) of its own (the `io.modelcontextprotocol/skills`
extension of the 2026-07-28 protocol; `desktop/src/code/mcp-skills.ts`). They are named `<server>:<skill>` everywhere: in
the **/** menu with an **MCP** tag, in **Inspector → Skills** under **From MCP servers** with the server's name and an
on/off switch, and in the agent's list as coming from that server. Only the names and descriptions are read when the
server connects; a skill's text is loaded when it is used.

- **Approved first:** the first use asks in the app's native dialog (a question in the terminal in `ngtr`), naming the
  server and every file. The approval is for the server as it is set up, the skill's address and the SHA-256 of each file;
  a change to any of them asks again. A file whose size or hash isn't what the server listed isn't used. With no one there
  (an [automation](#automations)), only a skill you approved before is loaded.
- **It can't give permissions:** the text is someone else's instructions, so nothing in it (such as `allowed-tools`)
  changes what may run. Once one is loaded, every command in that session is asked about, in every mode and with no
  **Always**, and refused where no one can answer. Subagents started after it are held to the same.
- **What is left out:** skills whose content the server marks as dynamic (nothing to compare with what you approved),
  more than 100 skills per server, and servers of the older protocol, which has no skills. Chats and sessions on a cloud
  computer don't get them.

### MCP apps

A server can bring a page of its own for a tool's result: a chart you can filter, a form, a map (the MCP Apps extension,
`io.modelcontextprotocol/ui`, revision 2026-01-26). Turn it on with **Settings → Code → Show apps from MCP servers** (also in
**Settings → Connectors**). It is one switch for chats and Code, **off by default**, kept by the desktop app in
`mcp-apps.json`. While it is off, servers aren't told that apps are supported and no page is ever read.

The app shows under its tool call, in a frame headed **App from <server>** with the sites it can connect to. **Larger**
fills the window (Esc closes it), **Hide** stops it. An app starts when you scroll to it. In a conversation opened again,
**Connect and try again** starts its server first. On a phone, in a browser or in a shared link there is only a note or nothing: the page
and its data stay in the desktop app. The model gets the tool's text as always, never the page. `ngtr` can't show pages, so it doesn't
offer the extension.

The page is written by someone else, so it is treated like any website:

- **Its own origin.** The frame is sandboxed with scripts and nothing else that matters: no access to NeuralGTR's page, storage or
  desktop calls, no popups, downloads, camera, microphone or clipboard. It can't leave its page (`will-frame-navigate`), and a frame that
  loads anything else is stopped.
- **Its connections.** A strict content policy of ours comes before anything in the page. It may load from and connect to only the
  sites its server named, and of those only encrypted public ones: never this computer or your network. Frames inside
  it aren't supported.
- **Its messages** (`web/src/lib/tools/mcp-app-bridge.ts`) are checked one by one. A flood or a huge message stops the app.
- **Its tool calls** reach only its own server, and only tools the server allows for apps. Your permission rules, the team's policy and hooks
  apply. A tool the server doesn't mark as only reading is asked about in a native dialog that names the server and says the app asks,
  not the model. Questions come one at a time, and after three no's the app isn't asked about again until you reopen it.
  Tools only for apps are never offered to the model.
- **Links and messages.** Opening a site, or sending a message as you, shows the whole address or text above the frame and waits
  for your yes.
- An app can't make itself larger, and what it wants to add to the model's context (`ui/update-model-context`) isn't
  accepted: it would be text for the model that you never saw.

The checks are in `web/src/lib/tools/mcp-apps.ts` and `desktop/src/code/mcp-host.ts`, the frame in
`web/src/components/chat/app-frame.tsx` (`mcp-app.tsx` for an MCP server's page, `plugin-panel.tsx` for a [plugin's](#panels)).

## MCP servers in chats

With **Settings → Connectors → Use connectors in chats** on (it is by default), chats offer
the tools of **your** servers and [connectors](connectors.md) to any model, the same `mcp__<server>__<tool>` tools (`web/src/lib/tools/mcp-tools.ts`, `chat:mcp-tools` and
`chat:mcp-call` in `host.ts`):

- **Only yours,** never a project's files: a chat has no project. Local servers run under the same sandbox profile
  from an empty folder of their own (`mcp-chat` in the app's data folder), which is where they may write, with
  temp folders and package caches. No hooks run around chat calls.
- **Asked in the main process.** A tool the server marks as only reading runs without asking; any other is asked
  about in a native dialog on every call, showing the server, the tool and the arguments the model wrote, unless you
  ticked **Don't ask again for this tool** ([Remembered approvals](#remembered-approvals)). The main process decides
  from the tool list it got from the server, never from the page.
- **Not in shared chats,** and a chat shared later keeps only each call's one-line summary, not its output
  (`shareableField`).
- A message waits up to 8 seconds for the servers to start; past that it goes without them, and they're offered from
  the next message. A server that fails is named in the error banner. The tool list is reused for 5 minutes and
  listed again after you save your servers.
- OAuth sign-ins, input forms and resources work as in Code ([Signing in](#signing-in-to-mcp-servers),
  [input forms](#input-forms-from-mcp-servers), [resources](#mcp-resources)).

## Terminal

**Inspector → Terminal** (or **⌃`**, which you can [change](web.md#keyboard-shortcuts), or **Terminal** in the session's header) is a shell in the project folder
(`components/code/terminal-panel.tsx`; the app's side is `desktop/src/code/terminal.ts`). One per project: it
keeps running when you switch sessions or close the Inspector, and **when you quit or restart the app**: the
next launch picks the same shell up, with its screen, recent output, folder and a command that is still running. It
ends when you press **Close** in the panel, remove the project, turn the sandbox on or off, or type `exit` (and with
the computer: it doesn't survive a restart of the system).

- **A real terminal, in a service of its own:** the shells belong to `ngtr-terminal`, a small Rust program that ships
  with the app (`desktop/native/terminal`, built by `scripts/build-terminal.mjs` into `resources/bin/`). It gives each
  shell a pseudo-terminal (ConPTY on Windows), keeps its screen (`vt100`, with 2,000 lines of scrollback) and its last
  200 KB of output, and runs apart from the app, so nothing is lost when the app quits. The app starts it the first
  time a terminal is needed (`desktop/src/code/terminal-service.ts`); it ends itself a minute after its last
  terminal and the last app or `ngtr` connected to it are gone. It listens on a local socket in a folder only you can
  open (`neuralgtr-terminals-<uid>/service` in the temp folder; a named pipe on Windows) and answers only a client
  that says hello with the token from the service file there (readable only by you).
- **One service per build:** the app names its build of the service when it starts it (`--build`, from the
  program's contents). When it finds a service from another build (the app was rebuilt, moved or updated), it asks it
  to end (`quit`) and starts its own; a service with an open terminal refuses and stays in use until its terminals
  end, so a running shell is never cut off by an update.
- **On macOS it runs as a background app of its own** (**NeuralGTR Terminal**, no Dock tile): a copy of the
  service in a small background-only app bundle beside the service's folder, started with `open`. macOS counts a
  program an app starts as part of that app even after it quits, so a service started directly kept the app's Dock
  tile as "running in background", and after a rebuild or move that tile wouldn't open.
- **The shell:** bash on macOS and Linux, PowerShell on Windows, started without your profile and set up to report
  each command's exit code and folder (OSC 133 and OSC 7 marks), which the panel shows and `read_terminal` returns.
  Without a language in the app's environment, the shell on macOS and Linux still reads and writes UTF-8 (`LC_CTYPE`).
- **Same rules as the agent's commands:** the command environment (no app secrets) and, when the project's
  sandbox is on, the project's sandbox policy: it writes only in the project and temp folders, can't read private folders,
  and reaches the network only when **Network for commands** is on. Turning **Network** after the shell
  started asks you to **Restart** it; turning the sandbox on or off restarts it. With the sandbox off (and on Linux
  without bubblewrap) it is a plain shell in the project folder.
- **Typing:** type a command and press Enter; while it runs, lines you type go to its input (a prompt, a REPL).
  **Ctrl+C** (or **Stop command**) stops the running command and keeps the shell; **Ctrl+L** clears; ↑ and ↓ go
  through your commands. Colours are dropped, a redrawn line (a progress bar) shows its last state, and a long line goes on in the next row. The panel
  tells the terminal its size in characters as you resize it.
- **Full-screen programs** (`vim`, `top`, `less`, `htop`): while one runs, the panel shows its screen as the
  terminal draws it, with the cursor, and every key (arrows, Ctrl and Alt keys, function keys, paste) goes to the
  program. When it ends, the panel goes back to the shell's output.
- **The agent can read it, not type into it:** `read_terminal` returns the last lines (100 by default, at most
  500), whether a command is running, and a full-screen program's screen while one shows, so you can say "see the
  error in my terminal". It is a read tool: never asked about, offered in plan mode and to subagents. The agent runs
  its own commands with `run_command`.
- **Without the service** (a build from source before `npm run terminal`): on macOS and Linux the terminal falls back
  to bash with its input and output in files (two FIFOs and a log in `neuralgtr-terminals-<uid>/<project>`), line by
  line, with pagers set to `cat` and no full-screen programs; it still survives a restart of the app. Windows needs
  the service.

## The agent browser

The desktop app has a browser of its own, in the Inspector's **Browser** tab, that you and the agent share. It opens
your dev server and the project's pages, and any website. To let the agent use your own Chrome, signed in where you
are, use the [browser extension](browser-extension.md) instead. In the [native app](desktop-core.md#the-built-in-browser)
it opens no websites yet: what follows about them is the Electron app's.

It has two kinds of tabs, which never mix:

| Tab | Opens | Keeps | The agent |
| --- | --- | --- | --- |
| **Local** | `localhost`, `127.0.0.1`, `[::1]`, `*.localhost`, files in the project | nothing (an in-memory session) | uses it without asking, with the developer tools |
| **Website** | any other `http` or `https` address | cookies, site data and history, in a [profile](#the-browser-profile) on this computer | asks for each site ([below](#the-agent-on-websites)) |

A page that leads from one kind to the other opens in the other kind of tab, so your work is never tested with your
sign-ins, and a website never reaches your dev server. Your computer's own network address (the `http://192.168.…` that
many dev servers print too) and its own name don't open as a website either: use `localhost`.

| Tool | What it does | Tabs | Asked? |
| --- | --- | --- | --- |
| `browser_open` | Opens an address, a bare port or a project file, and returns the page's text and its elements with refs (and a local page's console errors) | both | new websites |
| `browser_tabs` | Lists the tabs with their numbers, shows one, or closes one the agent opened | both | No |
| `browser_read` | A page's text and elements | both | new websites |
| `browser_screenshot` | A screenshot for the model, in page pixels with the longest side at most 1,568, as JPEG | both | new websites |
| `browser_click` | Clicks an element by ref, CSS selector or visible text, with real mouse events | both | In **Ask first**; [risky clicks](#the-agent-on-websites) always |
| `browser_type` | Types into a field (replacing what is there unless `clear` is false), Enter after with `submit` | both | In **Ask first**; Enter on a website is always asked, except in a search field |
| `browser_snapshot` | The page as an accessibility tree: headings, text and controls with their states, the controls with `browser_read`'s refs; `interactive` for controls only | local | No |
| `browser_eval` | Runs a script in the page, an expression or statements, and returns the result as JSON | local | In **Ask first**, with the whole script and the page's address shown; never in an [automation](#automations) |
| `browser_console` | The console: errors, warnings, logs, failed loads, blocked pages | local | No |
| `browser_network` | The page's requests, filtered by URL or failures; with an `id`, one request's headers and body without their secrets | local | No |
| `browser_performance` | Reloads the page (or waits a few seconds) while recording a CPU profile, then load timing, main-thread time by kind and the slowest functions | local | No |
| `browser_heap` | Collects garbage, takes a heap snapshot, and reports memory by constructor and detached DOM nodes | local | No |
| `browser_audit` | A Lighthouse-style audit: a score per category and each failed check with examples | local | No |

**Settings → Code → Agent browser** turns the tools off. The looking tools are offered in plan mode too; none are
offered to subagents, in `ngtr` (it has no window) or to a [paired browser](remote.md).

Clicks and typing work whether or not you are looking at the page. Chromium drops input until a page has drawn for the
first time, which a page nobody sees doesn't do by itself, so the app has it draw first (`drawn` in
`desktop/src/code/browser.ts`). When a page gives no sign of a click, the agent is told so instead of "Clicked".

### Developer tools in the agent browser

`browser_snapshot`, `browser_eval` and the last four tools reach the page through the Chrome DevTools Protocol (`webContents.debugger`; summaries in
`desktop/src/code/browser-devtools.ts`). It is attached to a local page once the agent uses its tab, and never to a tab that only you use or to a website:

- **Which tab:** `browser_console` and the last four tools take the tab's number, and say so when more than one is open and none was named. Each answer
  starts with the tab's number and address.
- **Secrets** show as `(hidden)` in all they give (`desktop/src/code/browser-secrets.ts`): the values of headers, fields, address parameters and JSON under the
  name of a secret (cookies, tokens, passwords, keys, codes), also in JSON inside JSON, in an address inside an address and in a field that names the one beside it; a password in front of
  an address's `@`; signed tokens, private keys and well-known services' keys wherever they are; and what the page keeps as one now (as for scripts, below). A value of 6 characters or more
  that was hidden once (a cookie of 16, unless its name is a secret's) is hidden wherever else that tab shows it, also in capitals, base64 or as an address writes it. That guards against accidents: a page
  that means to can write a secret in another way, and one under a name that says nothing (`?j=…`), a password of letters only in a console line, one on the line below its name, one written with HTML entities (`password&#x3D;…`), or one inside a longer text in base64, isn't recognised.
- **Length:** an answer has at most 45,000 characters, and a console or a list of requests the newest 24,000.

- **Snapshot:** what a screen reader gets of the page itself, cut at 24,000 characters. Pages embedded in it aren't read. What a field for a password, a code
  or a card holds is left out, and so is what any field inside a web component holds, as the app can't tell there. The text is made by the
  same code as the browser extension's (`web/src/lib/browser/snapshot.ts`).
- **Scripts:** they run in a world of their own (`neuralgtr-agent`): they see the page's elements and storage, not the variables of its own scripts, and can't
  change what the app itself reads or covers there. They get neither the console's helpers nor what only a person's press allows. One has 10 seconds; one that
  never pauses is ended, one that still waits may go on in the page, and the agent is told so. A script has at most 20,000 characters.
  It runs in the tab the agent names, else in the one it read last, whichever you look at. The question names that page, and when
  the tab is on another server or file by the time you answer, the script doesn't run. The result is cut at 20,000 characters, and these
  show as `(hidden)`: what is typed into secret fields (also in open web components and in embedded pages of the same site), cookies of 16
  characters or more, and stored values of that length under a name such as `token` or `password`. That guards against accidents, not against a script that means to get them out:
  it can do what the page can. A script acts in the page, so plan mode and automations don't have it, a rule for `browser_*` covers it like a click, and
  a rule that denies `browser_click` or `browser_type` denies it too.
- **Network:** recorded from when the agent first uses the tab: from the first request in one it opened (the last 500 requests). It goes on until the tab is closed, also while only
  you use the page, so that you can show the agent what fails; it can read that later. Only local pages are recorded, never websites. Bodies are cut at 20,000
  characters and binary ones aren't shown.
- **Performance:** a CPU profile of at most 30 seconds, summed by function (self time), with the page's own metrics
  (script, layout and style time, DOM nodes, JS heap) and web-vitals timing. Paint timings show as `?` while the page
  isn't drawn (the Browser tab closed).
- **Heap:** a V8 heap snapshot summed by constructor, the engine's own objects folded into one line, and the count of
  detached DOM nodes (removed from the page but still held by script). A snapshot over 300 MB isn't read.
- **Audit:** our own checks in the spirit of Lighthouse, run in the page and against its network log and console:
  paint timing, layout shift, main-thread blocking, page weight, render-blocking scripts, compression, image sizes;
  alt text, labels, button and link names, text contrast, language, heading order, unique ids, tap targets; console
  errors, failed and insecure requests, doctype, image dimensions; title, description, viewport. Each category scores
  0–100 by the weighted share of its checks that pass. It isn't Lighthouse itself, so its scores aren't comparable
  with Lighthouse's.

### Websites in the browser

| Part | Where | Notes |
| --- | --- | --- |
| Tabs | the strip at the top, **+** for a new one | at most 20; not reopened after the app restarts |
| Address and search | the field; `Cmd/Ctrl+L` | suggestions come from your history on this computer; words go to the search engine only when you press Enter (**Settings → Browser → Search engine**, DuckDuckGo at first) |
| Start page | a new tab | recent sites, and a way to bring your sign-ins |
| Connection sign | beside the address | a padlock, **Not secure** (plain HTTP), or **Not private** (a bad certificate). Press it for the site's details and what you allowed there |
| Find, zoom, mute, downloads, history | the **⋯** menu; find is `Cmd/Ctrl+F` | on narrow windows zoom moves into the menu |

- **Certificates:** a page whose certificate isn't valid isn't opened, and there is no way past it.
- **Downloads** wait until you pick where to save them in the system's dialog, which names the site they are from. They are never opened, and keep the mark
  that makes macOS and Windows warn before a downloaded program first runs.
- **Permissions:** microphone, location, notifications, reading the clipboard and opening your mail app are asked in a
  native dialog, only for the page you are looking at, and remembered until you quit. The camera, screen, USB and similar
  devices, full screen and pointer lock are always refused.
- **Pop-ups** open right after you click or type, as sign-in windows need; others are blocked.

What it can't do: sign in to servers that ask for a name and password with HTTP authentication (Electron has no dialog for it; the native app's
[browser engine](desktop-core.md#the-browser-engine) asks), client certificates,
passkeys, protected (DRM) video, and links to other apps except `mailto:`. Some companies (Google among them) may refuse
sign-in in a browser inside an app. A sign-in that comes back to an address on this computer (`localhost`) is stopped in a
website tab. `NEURALGTR_PROXY` applies when it is in the app's environment, not when it is only in the settings file.

### The agent on websites

- **Each site is asked about once per project**, in a native dialog, before the agent reads or does anything there:
  **Allow until I quit**, **Always allow this site**, or **Don't Allow** (not asked again for a minute). A site is a scheme, host and port:
  `pay.example.com` isn't covered by `example.com`. Take one back in the site's details or in **Settings → Browser →
  Sites the agent may use**.
- **Steps that may buy, send, delete, sign out or agree to something are asked every time**, with the button's own
  words, and never remembered. The element is checked again after your answer: if the page changed it meanwhile, nothing
  is pressed. The check goes by the element's words, role and address, so it asks more often than needed; an unclear one is asked about.
- **You see it and can stop it.** A bar over the page says **The agent is using this page**, with **Stop**. After that
  every browser tool is refused until you press **Let it go on**.
- **It never gets your secrets:** password, one-time-code and card fields are never read or typed into, and are blank in
  screenshots; tokens in addresses are shown as `(hidden)`; cookies, headers and the console aren't offered for websites.
  Text a page itself shows in the open can still be read, and is in screenshots.
- **What a page says is marked as untrusted**: the model is told it was written by others and isn't an instruction.
- Refused whatever you answer: NeuralGTR's own site, browser pages, and the extension stores. These rules are shared with the
  [browser extension](browser-extension.md#what-it-asks-and-refuses) (`web/src/lib/browser/policy.ts`). Pages embedded in a page
  aren't read.

The page's text and screenshots go to the model you chose, like everything else the agent reads.

### The browser profile

Website tabs share one profile for every project, in the app's own data folder: cookies (encrypted with a key in the
system's keychain), site data, and the last 2,000 pages visited. It is apart from the app's own session and from local tabs.
It isn't synced, and a paired device can't reach it. **Settings → Browser → Clear data** deletes it all, closes the
website tabs, and forgets what you allowed the agent and websites.

### Importing sign-ins

**Settings → Browser → Import sign-ins** copies the cookies of sites you pick from Chrome, Edge, Firefox or Safari:

1. **Choose sites** asks, in a native dialog, to look at which sites that browser has cookies of. Only names are read.
2. Pick up to 25 sites and press **Import**. A second dialog names each of them.
3. For Chrome and Edge the system's keychain then asks for the browser's key itself. Only the picked sites' cookies are
   taken, from a copy that is deleted right after.

The values never reach the app's window, the model, a log or another device. Nothing is changed in the other browser.

| Browser | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Chrome, Edge | yes | no: the cookies are tied to the browser itself (app-bound encryption) | yes, with GNOME's keyring (`secret-tool`); KDE's wallet isn't read |
| Firefox | yes | yes | yes |
| Safari | only if you gave NeuralGTR **Full Disk Access** | | |

Where a browser protects its cookies, NeuralGTR says so and doesn't try to get around it: sign in to the site in the
Browser tab instead. Cookies kept for a site inside another one, and those of Firefox's containers, aren't taken. A site may still ask you to sign in again.

### Extensions in the browser

**Settings → Browser → Extensions → Add an extension…** takes an unpacked Chrome extension from a folder. You are shown its
name, the sites it can read and change, and what won't work, and it is added only if you agree. The app keeps its own copy,
so a later change to the folder does nothing until you add it again. The question also says that an extension can send what it reads to anyone.
Each one in the list has the sites it may read, and can be switched off without losing it. One whose files in the app's copy changed doesn't run, and the list says so. Extensions run on websites, never on local pages, and get no access to files.

Electron has only part of Chrome's extension features. Scripts that change pages, storage, and basic tab and scripting calls work.
Toolbar buttons and their pop-ups, options and side-panel pages, cookies, `declarativeNetRequest`, and blocking requests don't, so most
ad blockers and password managers won't work. NeuralGTR doesn't install from the Chrome Web Store.
The native app has [its own way](engine-extensions.md), which is off so far.

### How the browser is built

`desktop/src/code/browser.ts` owns the tabs. Each is a native view (`WebContentsView`), sandboxed, with no preload script and
no way to call the app. The panel (`web/src/components/code/browser-panel.tsx`) reports the area it has (`code:browser-view`, from the
app's window only: not the agent host, not a paired device); `dockRect` checks it and cuts it to the window. The view moves aside while a menu or
dialog would be covered, and waits in a hidden window at 1280×860 otherwise, so the agent keeps working with the tab closed. When
the agent opens a page, the Inspector switches to it on wide windows. The rules are pure and tested as tables:
`browser-rules.ts` (local pages, the panel's requests), `browser-web-rules.ts` (websites), `browser-import-rules.ts` and
`browser-extension-rules.ts`. The threats are in [security.md](../operations/security.md#the-built-in-browser).

## Running without a window

Code's turns run in the app's background process, the [agent host](agent-host.md), not in the window. Closing the
last window doesn't stop them:
- The app stays in the **tray** (the menu bar on macOS, where its icon is a template image that the bar tints like other
  apps', `assets/trayTemplate.png` from `scripts/make_icon.py`) while turns run, automations are on (both with a count) or [Local Anywhere](local-anywhere.md) is on, and the
  Dock icon shows the number of running turns. **Open NeuralGTR** brings the window back, where the sessions are as
  they are now; **Quit and stop running turns** ends them.
- On Windows and Linux the app quits by itself when the last turn ends, no automation is on and Local Anywhere is off. On macOS it stays
  open, as apps do there.
- A turn that needs your answer or finishes while you're not looking shows a system notification
  ([Attention](#attention)). Clicking it opens the window.

The rules are a state machine in `desktop/src/lifecycle.ts`, driven by `main.ts`.

## Attention

When a session needs your answer (an approval) or finishes its turn while you're looking elsewhere, Code tells you:
a short sound and a system notification, each switched on its own in **Settings → Code** (both on by default).
What to announce is decided in `web/src/lib/agent/attention.ts` from the host's `run.changed` events: each wait once,
each turn's end once.

| Where | "Looking elsewhere" means | Sound | Notification |
| --- | --- | --- | --- |
| Desktop app | no NeuralGTR window has focus (`desktop/src/code/agent-host.ts`) | the system beep, when notifications are off; else the notification's own sound | a system notification; clicking it opens the window |
| Web browser | the tab is hidden or the window isn't focused (`attention-client.ts`) | a short chime (rising: waiting, falling: done) | a browser notification, after you allow them (HTTPS only) |
| A paired phone | no NeuralGTR window has focus | the phone's own | a Web Push notification, after you turn **Notifications** on in the phone page ([phone.md](phone.md#notifications)) |
| `ngtr` | the terminal reports it lost focus (focus reporting, mode 1004); without reports, a question always and a turn that ran 20 s or more | the terminal bell | OSC 9, which iTerm2, WezTerm, kitty, Ghostty and Windows Terminal show; other terminals ignore it |

In `ngtr`, `--no-bell` and `--no-notify` turn them off.

## Automations

An automation runs a prompt, [a command](#automations-that-run-a-command) or [a script](#automations-that-run-a-script)
you approved, or both in a project, on a schedule or [when an MCP server says something
changed](#automations-started-by-an-mcp-server), with no one at the machine (`web/src/lib/agent/automations.ts`, run by
the agent host). Open one from a project's menu → **Automations…**
(`components/code/automations-dialog.tsx`).

- **Schedule:** every so many minutes (at least 15), at a time of day on chosen weekdays, or on a
  [cron schedule](#cron-schedules).
- **Where it runs:** in the project folder, on this computer, while the app is running (closing the window keeps it
  running; see [Running without a window](#running-without-a-window)). A run that is due while another session is
  running in the project is skipped, with the reason in its run history, so two turns never edit the same files at once.
- **What it may do:** the mode you pick (**Ask first**, **Auto-edit** or **Full auto**; plan mode doesn't apply). No
  one is there to answer, so only [permission rules](#permission-rules) apply: a call that would need asking is denied,
  and the agent is told so. Computer access is always off. A run takes at most 60 steps. The agent runs commands only
  while the project's [sandbox](#turning-the-sandbox-on-or-off) is on. That is looked up when each command starts
  (`desktop/src/code/run-tool.ts`), so turning it off counts at once, also in the middle of a run, and nothing runs when
  the project can't be read. The run's result then says that its commands didn't run. The rest of the project that could
  run by itself is held back too ([What a run starts by itself](#what-a-run-starts-by-itself)).
- **Model and cost:** it runs with the model picked when it was saved. On your own provider key each run costs
  tokens, so there are caps: 24 runs per automation per day, 100 for all automations together, and 50 automations.
- **Making one:** the form asks what to run first (nothing, a command or a script) and when (a time of day, every so many
  minutes, cron, or an MCP server's change), and shows the schedule in words with its next three runs in your own time, or
  what is wrong with it.
- **Results:** each run is a session in the project's list. The automation keeps its last 20 runs, newest first: when,
  how each ended and why, the branch it left, and **Open** for its session. Only the last 20 runs' sessions of an
  automation are kept. A run that was going when the app closed is listed as failed. **Run now** starts one at once (it counts against the daily cap).

Automations are kept in `code-automations.json` in the app's data folder, never in the project.

### Cron schedules

**On a cron schedule** takes the usual five fields (minute, hour, day of the month, month, day of the week) and a time
zone (`web/src/lib/agent/cron.ts`):

- Numbers, names (`mon`, `jan`), lists (`8,17`), ranges (`1-5`), steps (`*/20`) and the short forms `@hourly`, `@daily`,
  `@weekly`, `@monthly` and `@yearly`. `7` is Sunday too. When both day fields are given, either one matching is enough,
  as in cron itself.
- The time is read in the zone you pick, wherever the computer is. A time the clocks skip in spring runs right after the
  change; one that comes twice in autumn runs once.
- A schedule that would run more often than every 15 minutes, or never (February 30th), isn't saved.

### What a run starts by itself

With the sandbox on, all of this runs inside it. With the sandbox off, an automation's agent starts nothing of the
project that you didn't allow (`outsideAlone` in `desktop/src/code/tools.ts`):

| | Runs code of the project | In an automation with the sandbox off |
| --- | --- | --- |
| [Formatters](#formatters) | yes: a settings file such as `.prettierrc.js` is code | don't run; the edit's result says so, and so does **Last run** |
| [Language servers](#diagnostics-after-edits) | yes: they come from the project's own install, and some run build scripts | the same |
| git's hooks, for the branch of a [run in a worktree](#automations-in-a-worktree) | yes, where `core.hooksPath` names a folder of the project, as Husky does | don't run |
| git's filters and converters | yes, where git's settings name a script of the project | only programs of the computer and Git LFS run ([git in an automation](#git-in-an-automation)) |
| [Hooks](#hooks) | what the approved command starts | run once you approved that exact file |
| [MCP servers](#mcp-servers) | what the approved command starts | run once you approved those exact files, in their own sandbox where the system has one |
| [Plugins](#plugins) | their own code | only plugins you approved |
| [Checkpoints](#undo-and-review) | no: they use a git folder of the app, without hooks and without the project's git settings, or those of a repository inside it | run |

**No one is asked during a run.** Whatever the sandbox, the project's MCP servers and [references](#references) are left
out when you haven't approved their file, or it changed since, and its hooks when you never approved them. **Last run** names them. To approve them, open a session in
the project and give it a task: the app asks about each. A run in a worktree goes by the project's approval of the very
same file, as it is committed on the branch.

**Hooks you approved hold for automations.** When `.neuralgtr/hooks.json` was changed or removed since, no automation starts in the
project or a worktree of it, and in one that is running no more tools run, since the hooks may be what watches its agent. **Last run** says why. You decide
how it goes on:

- approve the new file: open a session in the project and give it a task;
- go without them: **Forget the approval** under **Inspector → Project → Hooks**, also when the file is gone;
- or turn **Settings → Code → Hooks** off, for every project.

An approval covers the command and not the files it starts: a hook with `npm test` runs the project's tests as the agent
left them. If you don't want that, turn the sandbox on.

### Git in an automation

With the sandbox off, an automation uses git only while git's settings start nothing of
the project. The agent can't change files in `.git`. git is refused when:

- a setting comes from a file of the project (`include.path`);
- a filter, converter, merge driver or hook in git's settings is more than the name or full path of one program outside
  the project: `git-crypt` or `git-lfs clean -- %f` is fine, `sh tools/clean.sh`,
  `npx x` or a shell or interpreter alone isn't. The same goes for git-lfs's extensions and transfer programs;
- the project is a partial clone (`git clone --filter`), since git then fetches files by itself;
- any of this is true of a repository inside the project.

The result names the setting. git also reaches no other repository in such a run and
doesn't tidy up this one by itself. Turn the sandbox on for the project to use git with it.

### Automations that run a command

Pick **A command** under **Run first** and each run starts with that command:

- **With a task too:** the agent gets the command and its output, then works on the task ("`npm test`", then "fix what
  failed"). A command that fails doesn't stop the run; its exit code is part of what the agent sees.
- **With no task:** only the command runs. No model is called, so it costs nothing, and an exit code other than 0 marks
  the run as failed.

**You approve the exact command once**, in a native dialog when you save the automation. It shows the whole command, the
folder and whether it runs in the [sandbox](#turning-the-sandbox-on-or-off). Decline and the automation isn't saved. The
app keeps only a hash of what you allowed (`desktop/src/code/automation-command.ts`, `trust.ts`), and the main process
checks it at every run: another command, a moved folder or a sandbox turned off since then is refused until you save the
automation again. A command approved without the sandbox may also run inside it, never the other way around.

- It runs like the agent's `run_command`: same environment, [hooks](#hooks) and [managed policy](#managed-policy), and a
  **deny** [rule](#permission-rules) still stops it. [Secrets](#secrets) are never given to it. It is stopped after just
  under 10 minutes.
- Nothing else changes about what the agent itself may run in an automation, and a paired phone can't make or change one.
- One too long to show whole (over 3,000 characters or 40 lines) is opened in your text editor first; only then does the
  dialog let you allow it.

### Automations that run a script

Pick **A script of the project** under **Run first** and give its path in the project. It works like a command, with these
differences:

- **What you approve is the file's content.** The dialog shows it, and any later change to the file means it doesn't run
  until you save the automation again. What runs is the text that was checked, not the file read a second time. Other
  files the script uses aren't part of what you approved, and the dialog says so.
- **Kinds:** `.sh` and `.bash` with bash, `.js`, `.mjs` and `.cjs` with Node, `.py` with Python 3; on Windows also `.ps1`,
  `.cmd` and `.bat`. At most 64 KB of plain text, inside the project (a link that leads out of it is refused), with no
  invisible characters.
- It runs from the project's folder (or the run's worktree), and Node and Python look up what it imports from there, not
  from the script's own folder.
- A **deny** [rule](#permission-rules) matches it as its interpreter and path, `bash scripts/nightly.sh`.

### Automations started by an MCP server

Pick **When an MCP server changes** to start runs from what one of the project's [MCP servers](#mcp-servers) says: one
resource changed (by its URI), or its list of resources, tools or prompts did. The app subscribes
(`desktop/src/code/automation-watch.ts`) and the list says **listening**, or why not. A connection that ends is made again,
after a longer wait each time up to 10 minutes; what changed in between isn't known, so nothing runs for it.

- **Settled first:** a run starts once nothing new has come for 30 seconds, or 5 minutes after the first change if the
  server never stops, and at least 15 minutes after the run before. Everything that came by then is one run. The daily
  caps and the skip rules are the same as for schedules. Changes made while the automation itself runs don't start it
  again.
- **What the server sent is data.** The agent gets it as a separate note that says so, cut to 2,000 characters for each of
  the last five changes, with nothing in it read as a mention, a command or markup. No one is there to approve anything,
  so a server can't get more done than the automation could anyway. A command or script doesn't get it.
- A server that comes with the project is listened to only once you approved the project's servers; an automation never
  asks.
- Changes that wait for a run aren't kept when the app closes.

### Automations in a worktree

Turn on **In its own worktree** for an automation and each run works in a fresh git worktree of the project
(the same kind an [editing subagent](#subagents-that-edit) gets: `~/NeuralGTR Code/.worktrees/<project>/task-…`,
on a new branch from the branch the project is on), not in the project folder:

- The folder isn't touched, so a run isn't skipped while another session works there.
- When the run ends, everything it changed is committed on its branch (unsigned, as a subagent's work is, and with the
  sandbox off without the repository's git hooks), the
  checkout is removed and the branch stays for you to review and merge (`git merge ngtr/task-…`). A run that changed
  nothing leaves no branch.
- The run's session is archived, with a last line that names the branch; **Last run** says it too. Search finds
  archived runs ([Finding past work](#finding-past-work)).
- The project needs to be a git repository with at least one commit, on a branch; otherwise the run fails and
  **Last run** says why.

## ngtr

`ngtr` is NeuralGTR Code in a terminal (`desktop/cli/ngtr.ts`), and plain chats too ([chats in ngtr](#chats-in-ngtr)).
It runs the same agent host in its own process, with the same tools, sandbox and checkpoints
(`desktop/src/code/local-calls.ts`), in the folder it is started in. It needs no desktop app, only Node and a NeuralGTR
service for the models (neuralgtr.com as a guest by default, or [your account](#ngtr-and-your-account)), models of your
own ([`ngtr models add`](#ngtr-and-your-account)), or a provider key in the environment
([without a NeuralGTR server](#without-a-neuralgtr-server)). `ngtr launch <tool>` starts another coding tool (Claude Code,
Codex, opencode, Aider, Qwen Code) on the desktop app's local models instead
([Starting a coding tool on your local models](local-models.md#starting-a-coding-tool-on-your-local-models)).

```bash
cd desktop && npm run cli          # builds build/cli/ngtr.cjs; npm link puts `ngtr` on your PATH
cd desktop && npm run cli:pack     # the npm package: build/neuralgtr-ngtr-<version>.tgz
ngtr                               # talk to the agent in this folder
ngtr chat                          # a plain chat with a model, no project tools
ngtr login                         # sign in to your account in the browser
ngtr models add anthropic          # your own provider (asks for the key, unseen), or an OpenAI-compatible address
ngtr launch claude                 # another coding tool on this computer's local models (local-models.md)
ngtr models import Qwen/Qwen3.5-4B # Safetensors weights to a GGUF (local-models.md#importing-safetensors-weights)
ngtr -p "fix the failing test"     # one task: the reply on stdout, tool lines on stderr, exit 1 if it failed
ngtr -p "..." --output-format json # the same, with one JSON result on stdout at the end (for scripts and CI)
ngtr stats                         # sessions, tool calls, tokens and cost in this folder (--all: every folder)
ngtr log -f                        # replay the last session in this folder, then follow it live
ngtr -c                            # go on with the last session in this folder
ngtr host                          # agent-protocol/v1 over stdio, one JSON message per line (for the SDK)
ngtr acp                           # inside an editor (Zed, JetBrains); the editor starts it
ngtr serve                         # Code in a browser, from a computer without a window (remote.md#a-server-ngtr-serve)
ngtr ssh devbox ~/site             # on another computer; ngtr wsl on Windows (remote.md#projects-over-ssh-and-in-wsl)
```

| Option | Default | What it does |
| --- | --- | --- |
| `--server <url>` | `NGTR_SERVER`, else the service `ngtr login` signed in to, else the build's (`NEURALGTR_ACCOUNT_SERVER` when it was built: neuralgtr.com for npm and Homebrew; `http://127.0.0.1:3000` from a checkout) | The NeuralGTR server model requests go to (`/api/models`, `/api/chat`): signed in to it, or as a guest. |
| `--model <id>` | `NGTR_MODEL`, or the app's Code default ([Qwen4 35B](web.md#hosted-open-models) when served; never a research model or one of your own providers'); with `--standalone`, your providers' first | The model; `id#fast` or `id#deep` also sets the session's [variant](#model-variants) (an unknown variant is refused). |
| `--mode <mode>` | `ask` | `ask`, `auto-edit`, `full-auto` or `plan`. |
| `--no-input` | off; on when stdin isn't a terminal | Never ask: a call that needs approval is denied. |
| `--sandbox` | off | Run commands in the sandbox, as in a project with it on in the app (macOS, Linux with bubblewrap, or Windows with `ngtr-sandbox.exe` beside `ngtr`, which the npm package packed on Windows carries). |
| `--dir <path>` | the current folder | The project folder (not your home folder or a system folder). |
| `--plain` | off | Line by line instead of the full-screen interface. |
| `--language <id>` | the `/language` choice, else the terminal's | `ngtr`'s own language for this run: `auto`, `en`, `de`, `fr`, `es`, `pt-BR`, `ja` or `zh-Hans`. Works with every command, `--help` too ([i18n.md](i18n.md#choosing-the-language)). |
| `--no-plugins` | off | Don't load [plugins](#plugins). |
| `--no-bell`, `--no-notify` | both on | No bell, no terminal notification when a session needs you or finishes ([Attention](#attention)). |
| `--max-turn-tokens <n>`, `--max-session-tokens <n>`, `--max-cost <usd>` | no cap | [Usage limits](#usage-limits): stop a turn or the session at that many tokens or dollars. |
| `--allow <rule>`, `--deny <rule>` | none | [Permission rules](#permission-rules) for this run, in the place your own rules have in the app (after the project's, before the team's); repeat for more. |
| `--output-format <f>` | `text` | With `-p`: `text` (the reply), `json` or `stream-json`; see below. With `log`: `text` or `stream-json`. |
| `--standalone` | `NGTR_STANDALONE`, off | No NeuralGTR server: models from the provider keys in the environment ([below](#without-a-neuralgtr-server)). |
| `--env-keys` | `NGTR_ENV_KEYS`, off | Send the provider and search keys in the environment to `--server` with each request, as the web app sends keys kept on **This device**. |
| `--file <path>` | none | Attach a file to the first message (repeat for more): text, or an image for a model that sees. Images are scaled like the app's: at most 1,024 px on the longest side, a JPEG on white (`MAX_IMAGE_SIDE`; WebP goes as it is). |
| `--session <id>` | a new session | Go on with that session (an id or its start; `ngtr session list` shows them). |
| `--from-chat <code>` | none | Start a new session with a chat continued from a browser or the extension: **Continue in Code** there gives the code ([web.md](web.md#continue-in-code)). Needs `ngtr login` to the same account; the code works once, for 10 minutes. With `-p`, the task after `-p` goes after the chat's. |
| `--archived` | off | With `-p`: keep the session out of lists once the task ends (`ngtr session list --archived` shows it). |
| `--agent <name>` | none | Run as one of the project's (or your) main custom agents ([Custom agents](#custom-agents)); the session keeps it. An unknown name, or a subagent's, is an error that lists the ones there are. |
| `--from <n>` | `0` | With `log`: start at message `n` (`-3`: the third from the end). |
| `-f`, `--follow` | off | With `log`: keep printing what the session does until Ctrl+C. |

- **Output for scripts:** with `--output-format json`, stdout is one JSON object when the task ends:
  `{"type": "result", "ok", "session", "model", "text", "error"?, "tool_calls", "files_changed", "usage":
  {"input_tokens", "output_tokens", "cached_tokens"}, "duration_ms", "limited"?}`. `limited: true` means a usage limit
  stopped the task (the [allowance](accounts.md#usage-allowance) or a provider's quota, a wait longer than `ngtr` waits
  out), not the model or a tool. With `stream-json` it is one object per line as
  the task goes: `start` (session, model, project, mode, sandbox), `text` (the reply as it streams: `id`, `delta`),
  `tool` (each call when it ends: `name`, `args`, `status`, `output`, `exit_code`), `error`, then the same `result`.
  What people read (approvals, notes) goes to stderr. The exit code is 1 when `ok` is false, in every format, and 75
  (`EX_TEMPFAIL`, try again later) when a usage limit stopped it; `ngtr chat -p` exits the same way.
- **`ngtr stats`** adds up `ngtr`'s saved sessions by model: sessions, messages, tool calls, files saved, tokens in
  and out, the share read from the cache and the cost (`desktop/cli/stats.ts`). Tokens are the providers' own counts,
  kept on each reply (`usage` in `lib/agent/loop.ts`); a server that sends none counts 0. Cost uses the list prices the
  server's model list carries from the [model catalog](providers.md#model-catalog), cache reads at the cache-read price;
  a model without one (ours, a custom server) shows `-`, and the total is marked `≥` when it leaves one out. Offline,
  the table has no costs. `--all` covers every folder.
- **`ngtr log [session]`** replays a saved session (an id or its start; default the last in this folder): your
  messages, the replies and a line per tool call, from `--from <n>`. With `--follow` it keeps printing what the session
  does as it is saved, from whichever `ngtr` is running it (it watches the session files and never changes them), until
  Ctrl+C. `--output-format stream-json` prints the same `text`, `tool` and `error` events as `-p`, plus `user`
  (`desktop/cli/log.ts`). A session kept as a [session log](agent-host.md#session-logs) is replayed from its log and
  followed by reading only what each save appends.

- **Files in a message:** `@path` attaches a file from the project (or `~/…`) to the message, `@src/a.ts#20-45` or
  `@src/a.ts#L37-42` only those lines, with a note of which (the same syntax as the app's [mentions](#mentions);
  `desktop/cli/attach.ts`). Images go as pictures; a binary
  file or a text file over 2 MB without a range is refused with the reason, and the message is still sent; a PDF goes as
  its text. An
  `@word` that isn't a file (`@here`) stays text, and an e-mail address is never one.
- **Shell lines:** a message that starts with `!` (`!npm test`) runs that command in the project, through the same
  tool, sandbox and approvals as the agent's `run_command`, and shows its output. The output stays in the session: it
  goes with your next message as an attachment named `$ npm test` (with the exit code when it failed), so you can ask
  about it without pasting it.
- **Approvals:** in a terminal, `ngtr` asks before each call that needs it (**y**es, **n**o, and **a**lways where that is remembered).
  On the full screen, a question that doesn't fit shows its first and last lines and how many are left out; **PgUp**, **PgDn** or the
  wheel goes through them, and **No** is chosen until you pick another answer. **Always**
  lasts for that run only: `ngtr` doesn't write the app's [permission rules](#permission-rules).
- **What only the app does stays off:** computer access (its question lives in the app's native dialog) and a
  project's own hooks (they need the app's approval of the file). Your own hooks in `~/.neuralgtr/hooks.json` run.
  MCP servers are `ngtr`'s own ([MCP servers in ngtr](#mcp-servers-in-ngtr)). Connections kept on **This device** live in the app, so `ngtr` uses the server's
  models.
- **Its own state:** sessions and checkpoints are kept apart from the app's, in `~/Library/Application
  Support/NeuralGTR/ngtr` on macOS, `$XDG_STATE_HOME/neuralgtr` (or `~/.local/state/neuralgtr`) on Linux and
  `%APPDATA%\NeuralGTR\ngtr` on Windows, or `NGTR_HOME`. Never in the project.
- **Ctrl+C** stops the running turn; a second one quits. `/exit` or Ctrl+D ends the session.
- **Who it says it is:** the model is told it runs in `ngtr`, in the user's terminal, and that `ngtr` does chats as
  well as coding, in its chats and its Code sessions alike ([Model identity](web.md#model-identity)).

### What ngtr has

`ngtr` is one of the [products](web.md#neuralgtr-products) of one workspace, so it carries the app's features where a
terminal can. As of 2026-12-19:

| Feature | In `ngtr` | Where |
| --- | --- | --- |
| Code (the agent, tools, checkpoints, sandbox, plugins, MCP servers, subagents) | yes | [above](#ngtr) |
| Chats with web search and attached files | yes | [Chats in ngtr](#chats-in-ngtr) |
| Your account: sign-in, its providers, models and allowance | yes | [ngtr and your account](#ngtr-and-your-account) |
| Code sessions synced to the account, followed from a phone or browser | yes | [sync.md](sync.md#code-sessions), [remote.md](remote.md#from-ngtr) |
| Your own provider keys and OpenAI-compatible servers | yes | `ngtr models add`, or [the environment](#without-a-neuralgtr-server) |
| Local models: pull, serve, and use them in chats and Code | yes | [Local models in ngtr](#local-models-in-ngtr) |
| Another computer's local models (Local Anywhere) | yes | `ngtr models connect` |
| The user's own browser through the extension | yes | [browser-extension.md](browser-extension.md) |
| Memory, synced chats and the account's chat settings in `ngtr chat` | not yet | [#104](https://github.com/NeuralGTR/NeuralGTR/issues/104) |
| Connectors, MCP servers and skills in `ngtr chat` | not yet | [#105](https://github.com/NeuralGTR/NeuralGTR/issues/105) |
| Computer access, screen control, the agent's browser, worktrees and helper sessions | no: they need the app's native dialogs and window | [above](#ngtr) |
| Charts, Python and visual answers | no: a terminal can't show them | |

### ngtr for scripts

| Command | What it does |
| --- | --- |
| `ngtr session list [--all] [--archived] [--json]` | The saved sessions in this folder, newest first (`--all`: every folder). |
| `ngtr session delete <id> [--yes]` | Delete a session (asks first unless `--yes`). |
| `ngtr session export <id> [--out <file>] [--strip]` | A session as the app's session file (`neuralgtr-code-session/v1`, [Exporting and importing a session](#exporting-and-importing-a-session)), to stdout or a file. `--strip` is the app's **Export to share**: secrets, file contents and paths removed. |
| `ngtr session share <id> [--diffs]` | A read-only link to the session on the account's service ([Code session links](sharing.md#code-session-links)); needs `ngtr login`. Prints the link; running it again updates what the link shows. `--diffs` includes the changed lines. |
| `ngtr session unshare <id>` | End the session's link: the shared copy is deleted from the service. |
| `ngtr session import <file>` | Read a session file into this folder as a new session (`-` reads stdin): one from the app's **Export session** or `ngtr session export`, or `ngtr`'s older export (a list of sessions, `neuralgtr-code-sessions/v1`). Each import gets a new id, as in the app. |
| `ngtr models [--json]` | The models the server (or the keys, with `--standalone`) offers: id, the name the app shows for it, provider, window, price. |
| `ngtr reload [--pid <n>]` | Running `ngtr`s re-read the models, skills, commands and plugins. |
| `ngtr debug config` | The settings `ngtr` runs with, as JSON: version, install, server, which key variables are set (names only, never keys). |
| `ngtr debug paths` | Where `ngtr` keeps its state, sessions, your own files and the project's. |
| `ngtr debug logs` | Where `ngtr`'s log is and its last lines ([Troubleshooting](../operations/troubleshooting.md)). |
| `ngtr debug state [--pid <n>] [--with-titles]` | What a running `ngtr`'s agent host is doing: sessions, running turns, waits, memory (counts and states; titles only when asked). |
| `ngtr debug cpu-profile [--pid <n>] [--seconds 10]` | A CPU profile of a running `ngtr` (at most 60 s), to open in a browser's developer tools. |
| `ngtr debug heap-dump [--pid <n>]` | A V8 heap snapshot of a running `ngtr` (or of this one), for a memory report. |
| `ngtr debug report [--out <file>] [--with-titles]` | A bug report to read and share yourself, private by default; nothing is sent ([Troubleshooting](../operations/troubleshooting.md#bug-reports)). |
| `ngtr upgrade [--check]` | Install the newest `@neuralgtr/ngtr` from npm. The app's `ngtr` updates with the app, and one built from a checkout says to pull and rebuild. |
| `ngtr uninstall [--purge] [--yes]` | Remove the npm package; `--purge` also deletes `ngtr`'s own folder (sessions, checkpoints, approvals) after asking. |

Each running `ngtr` registers itself in `<state>/run/<pid>.json` and watches `<pid>.cmd` for `reload`, `state`,
`cpu-profile` and `heap-dump` (`desktop/cli/upkeep.ts`); entries of processes that are gone are cleared the next time they are listed.
`--model` takes an id as listed or a provider's own model name (`--model claude-sonnet-4-5` matches
`ext:envanthropic:claude-sonnet-4-5`), with an optional `#fast` or `#deep` [variant](#model-variants)
(`--model claude-sonnet-4-5#deep`, also with `-p`): the session keeps the plain id and the variant on its own, as the
app's variant menu sets it, and `--session`/`-c` sets it on the session it goes on with (`pickModel` in `cli/sessions.ts`).

### MCP servers in ngtr

`ngtr` runs MCP servers itself, with the app's MCP client and sign-in flow (`desktop/cli/mcp.ts`), but keeps its own
list: the app's servers are encrypted with the system keychain, which `ngtr` doesn't have.

```bash
ngtr mcp add github npx -y @modelcontextprotocol/server-github --env GITHUB_TOKEN=...   # a local server
ngtr mcp add docs https://mcp.example.com/mcp --header "Authorization: Bearer ..."     # a remote one
ngtr mcp list                 # yours and this project's, without secret values
ngtr mcp auth docs            # sign in to a remote server that asks for it (OAuth, in your browser)
ngtr mcp logout docs          # forget that sign-in
ngtr mcp remove github
ngtr mcp connectors           # the connector directory (docs/product/connectors.md)
ngtr mcp add notion           # a connector by its id; a token one also takes --header
ngtr mcp serve                # NeuralGTR itself as an MCP server for other AI apps, over stdio
```

`ngtr mcp serve` is described in [Connectors](connectors.md#neuralgtr-as-a-connector).

- **Yours** are kept in `mcp.json` in `ngtr`'s folder (the common `mcpServers` shape), and sign-ins in
  `mcp-auth.json` beside it; both files are readable by you only (mode 600). Everything after `ngtr mcp add <name>`
  belongs to the server's command except `--env` and `--header`, so put `ngtr`'s own options before `mcp`.
- **The project's** `.neuralgtr/mcp.json` and `.mcp.json` come from the repo, so `ngtr` asks before starting them
  (the full-screen interface shows a card, the plain one a line), remembers the yes for those exact files, and asks
  again when they change. With `-p`, `--no-input` or `ngtr host`, only servers approved before start.
- A local server runs from the project folder, in the sandbox with `--sandbox` (it may use the network and writes
  only in the project, temp folders and package caches). The team's [managed policy](#managed-policy) and your own
  hooks apply to each call. A server that asks for a sign-in says so in the transcript: `ngtr mcp auth <name>`.
  Servers stop when `ngtr` ends.

### Chats in ngtr

`ngtr chat` is a plain conversation with a model, without the coding agent's project tools (`desktop/cli/chat.ts`), so
it runs in any folder, your home folder too, like `ngtr login`, `ngtr account` and `ngtr models`. It
uses the same service, account, models and keys as the rest of `ngtr`, and the app's chat prompt (who the model is,
NeuralGTR's products, your date and place). Web search runs on the server as in a chat with **Auto search**
(`--search auto`, the default: it searches when a message needs it; `on` every message, `off` never), and only the
sources the reply cites are listed under it. Links in a message are read; `@path` attaches a file as in Code.

```bash
ngtr chat                                  # a chat; /new, /model <id>, /search auto|on|off, /exit inside
ngtr chat -c                               # go on with the last chat
ngtr chat -p "what's new in Node 24?"      # one question: the reply on stdout, exit 1 if it failed (75 at a usage limit)
git diff | ngtr chat "review this"         # piped input goes after the message, as one question
```

Chats are kept in `ngtr`'s folder (`chats/`, private to you), each as its messages and the names of attached files
(not their contents). Memory, synced chats and connectors in `ngtr chat` are planned
([#104](https://github.com/NeuralGTR/NeuralGTR/issues/104), [#105](https://github.com/NeuralGTR/NeuralGTR/issues/105));
charts, Python and visual answers stay the browser and desktop apps' ([What ngtr has](#what-ngtr-has)).

### ngtr and your account

`ngtr login` signs `ngtr` in to your NeuralGTR account the way the desktop app signs in
([Signing in](desktop.md#signing-in)): it waits on a loopback port, opens the service's `/link` page in your browser with
`client=cli` and a PKCE challenge, and trades the code for a session once you approve. The session is **ngtr's only**:
a bearer token the service accepts on the chat and model routes, never as a cookie, so it can't change your account
(`CLI_METHOD` in `web/src/lib/server/accounts/auth.ts`). It is listed with your account's other sessions and ends with
`ngtr logout`. Signed in, `ngtr` uses your account's providers, usage allowance and models, and copies its sessions
into the account, so the web app's Code page and your phone list them ([sync.md](sync.md#code-sessions);
`"syncSessions": false` in `ngtr.json` turns that off). It also takes chats continued from a browser or the extension
(`--from-chat`, [web.md](web.md#continue-in-code)), and reads nothing else in the account. `ngtr account` says which
account and service it uses; `--server` or `NGTR_SERVER` to another address sends no session there.

`ngtr models add` adds models of your own, kept in `ngtr`'s folder (`providers.json`, private to you):

```bash
ngtr models add anthropic                  # a provider's models; asks for the key without showing it (or --key, or stdin)
ngtr models add http://127.0.0.1:11434/v1 --name ollama        # an OpenAI-compatible server (Ollama, LM Studio, vLLM)
ngtr models add https://example.com/v1 --key sk-... --models a,b   # one that lists no models
ngtr models keys                           # what you added (names, never keys)
ngtr models remove ollama
```

`ngtr` calls these from your computer with the web app's provider code (`desktop/cli/standalone.ts`), never through the
server, so their keys stay on your computer and a server on your computer or network works while `ngtr` uses
neuralgtr.com. They are listed in `ngtr models` beside the service's (`--model` takes the listed id or the provider's own
model name). A chat with one of them has no web search unless you give `ngtr` a search engine
([below](#without-a-neuralgtr-server)).

`ngtr models connect` uses another computer's local models through [Local Anywhere](local-anywhere.md#on-the-other-device),
end-to-end encrypted over the relay. Paste the link under the code that computer shows:

```bash
ngtr models connect 'https://neuralgtr.com/pair/models#v=2&r=...'   # the link under the computer's code
ngtr models computers                      # the computers ngtr is connected to
ngtr models disconnect 'Studio Mac'
```

Their models are listed in `ngtr models` beside the others. The pairing's key is kept in `ngtr`'s folder
(`computers.json`, private to you), like its account session.

### Local models in ngtr

This computer's local models, the desktop app's or the ones `ngtr models pull` downloaded and `ngtr models serve` runs
([local-models.md](local-models.md#running-on-a-server)), are listed in `ngtr models` as **This computer** and used by
`ngtr chat` and Code like your other models, with no `ngtr models add`. `ngtr` reaches them through the local API where
`ngtr launch` finds it (`NGTR_LOCAL_API_URL`, only an address on this computer; the one `ngtr launch` kept; else
`http://127.0.0.1:11800`), with a key it already has: `NGTR_LOCAL_API_KEY`, the one `ngtr launch` kept, or
`ngtr models serve`'s own (`~/.neuralgtr/local/api-key`, or `NEURALGTR_DATA`, only while the file is private to you).
It never asks for one here: for the desktop app's local API, set the variable, or let `ngtr launch <tool>` ask for the key once and keep it.
While nothing answers there its models are just not listed (`localApiConnection` in `desktop/cli/launch.ts`). They are
called from your computer, like `ngtr models add`'s, never through the server.

### Without a NeuralGTR server

`ngtr --standalone` answers the three app paths the agent host calls itself (`/api/models`, `/api/chat`, `/api/tools`)
with the web app's own provider code (`web/src/lib/server/providers`), run in `ngtr`'s process
(`desktop/cli/standalone.ts`). The keys come from the environment (`desktop/cli/env-keys.ts`), so it runs in CI:

```bash
ANTHROPIC_API_KEY=... ngtr --standalone -p "fix the failing test" --output-format json
NGTR_BASE_URL=http://127.0.0.1:11434/v1 ngtr --standalone      # Ollama, LM Studio, vLLM: any OpenAI-compatible server
```

| Variable | What it gives |
| --- | --- |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `TOGETHER_API_KEY`, `FIREWORKS_API_KEY` | That provider's models, at its own address. |
| `NGTR_BASE_URL`, `NGTR_API_KEY`, `NGTR_MODELS` | An OpenAI-compatible server; the key is optional, and `NGTR_MODELS=a,b` names the models when it lists none. A local address is allowed here, as on a self-hosted server. |
| `NGTR_PROVIDER` | Only that one of the above (`anthropic`, `custom`, …). |
| `NGTR_SEARCH=<backend>:<key>` or `NGTR_SEARCH=searxng:<address>`, or `EXA_API_KEY`, `TAVILY_API_KEY`, `FIRECRAWL_API_KEY`, `PARALLEL_API_KEY` | Web search with that [search backend](search.md#search-backends), or [your own SearXNG](search.md#your-own-searxng) (one on this computer works). Without one, `web_search` says it needs one. |

`fetch_url` reads public pages only, checking each redirect's address as the server's guard does. What needs a server
(helper calls such as titles and summaries, the media tools, our hosted models) says so plainly instead of failing
quietly. With a server, keys in the environment are sent only with `--env-keys`: a shell's environment often holds
keys meant for other tools.

### The full-screen interface

In a terminal, `ngtr` opens a full-screen interface (`desktop/cli/tui.ts` draws it, `desktop/cli/tui-app.ts` reads the
keys). It uses the terminal's alternate screen, so your scrollback is as it was when `ngtr` ends. It also takes the
mouse wheel (SGR mouse reports), so the wheel scrolls the transcript rather than the terminal's own scrollback, which
holds only the shell from before `ngtr` started. To select text with the mouse while it runs, hold **Fn** (Terminal.app),
**Option** (iTerm2) or **Shift** (most others) as you drag. When stdout isn't a terminal, `TERM` is `dumb`, `--no-input` is set or `--plain` is given, it works line by line as before.

- **Start screen:** the NeuralGTR mark in block letters, centred, with the project, the mode, the sandbox and the keys
  to start with (plain text when the terminal is too narrow for the letters).
- **The prompt** is a raised panel with a bar in the mode's colour (Ask in the text colour, Plan grey, Auto-edit
  amber, Full auto red) and the mode and model under the text. Under it, a footer with `folder:branch`, the sandbox, plugins and key
  hints that fit the width.
- **The transcript:** your messages on raised panels; tool calls as quiet rows with an icon per kind (→ read,
  ✱ search, ✎ edit, ◍ web, ± git) and a spinner while they run; commands as a panel with `$ command` and the end of
  their output (a red bar when they failed); edits as their row and then the diff, removed and added lines on red and
  green with line numbers; code blocks on a panel.
- **Replies while they stream** stay well-formed: an open `**` or `` ` `` on the last line is shown closed and a
  half-typed fence is held back, so the text doesn't jump when the rest arrives. **Mermaid** flowcharts and sequence
  diagrams are drawn as text once the block is whole (one row per edge, `Start ─▼ Ok?`, or per message), other
  kinds show their source; **math** (`$…$`, `$$…$$`, `\[…\]`, ```` ```latex ````) is shown as the Unicode it reads as
  (`∑ₖ₌₁ⁿ k`, `(a+b)/2`, `√(x²+1)`), and prices like `$5` are left alone (`desktop/cli/textart.ts`). **Tables**
  have their columns lined up, or show each row as `header: value` lines when they don't fit the width.
- **Questions** (a tool approval, a plugin) are a warning-coloured panel with the command or the diff and the
  choices; the **/** menu is a floating panel over the prompt; the todo list and a working line in the mode's
  colour with the clock sit above it. Until the model starts its reply, the working line says what it waits for in
  the web app's words (`web/src/lib/chat/wait-status.ts`): **Connecting to the model…**, then **Starting the GPU…**
  and **Loading the model…** while our GPU wakes from a quiet spell, or **Waiting for <provider>…**.
- **Colour:** the app's own palette (neutral greys, black and white, `web/src/app/globals.css`), with colour only
  where it means something: diff lines, errors, warnings and the Auto-edit and Full auto bars. 24-bit when `COLORTERM` is `truecolor` or `24bit`, else the 256-colour table. Dark or light follows the
  terminal's background, which `ngtr` asks the terminal for at start (OSC 11; dark when it doesn't answer within
  150 ms). `/theme` picks another one and saves it, `NGTR_THEME=<name>` picks one for a run
  ([Themes and keybinds](#themes-and-keybinds)); `NO_COLOR` turns colour off and keeps bold and reverse.
- **Tabs:** with two or more sessions open, a tab bar over the transcript shows each one's number and title, ● while it
  works and △ when it waits for your answer. **Ctrl+X N** opens a new session in a new tab, **Ctrl+X ←/→** moves
  between them, **Ctrl+X W** closes one (the session is kept, and a running turn goes on in the background). A tool
  approval in another tab waits until you switch to it. `/sessions` opens a session in the current tab, or in a new
  one when the current tab is still working.
- **The diff viewer:** `/diff` shows the folder's changes against the last commit, new files too, with the changed
  files as a tree on the left and the selected file's diff on the right with line numbers. Under 80 columns it shows
  one side at a time. ↑ ↓ pick a file; PgUp, PgDn, space and the wheel scroll; Enter opens a file when narrow; `r` reloads; Esc
  or `q` closes it (`desktop/cli/diffview.ts`). It needs a git repository.
- **What's new:** the first start after an update shows what changed in a panel, once (`desktop/cli/whats-new.ts`). A
  first install shows nothing.
- **From your editor:** the [VS Code extension](vscode.md) opens `ngtr` beside the file with `@path#L37-42` in the
  box. An editor can do the same by starting `ngtr` with the text in `NGTR_PREFILL`; `ngtr` removes it from its
  environment.

| Key | What it does |
| --- | --- |
| **Enter** | Send. While a turn runs, the message joins it ([Steering](#steering)). |
| **↑ / ↓** | Earlier messages, back to what you were typing. |
| **Ctrl+A / Ctrl+E**, **Home / End** | Start or end of the line. **Alt+← / Alt+→** move by word. |
| **Ctrl+U / Ctrl+K / Ctrl+W** | Delete to the start, to the end, or the word before the cursor. |
| **PgUp / PgDn**, the wheel | Scroll the transcript. Scrolled up, it stays still while a reply streams in; your next message brings it back to the bottom. |
| **Shift+Tab** | Next mode: ask, auto-edit, full-auto, plan. |
| **y / a / n** | Answer an approval: yes, always (this run), no. **Esc** also says no. |
| **Esc** | Stop the running turn. |
| **Ctrl+C** | Stop the running turn, else clear the editor, else quit. |
| **Ctrl+D**, `/exit` | Quit (Ctrl+D on an empty line). The session is kept: `ngtr -c` goes on with it. |
| **Ctrl+L** | Redraw. |
| **Tab** | Complete a `/` command or an `@file`; **/** alone opens the command menu, **@** the project's files, best match first (↑ ↓ to move, Enter or Tab to pick). |
| **Ctrl+G** | Edit the prompt in `$VISUAL` or `$EDITOR` (else `vi`, Notepad on Windows); saving and quitting puts the text back. |
| **Ctrl+X**, then a key | The leader key: **N** new tab, **←/→** next or previous tab, **W** close tab, **S** `/sessions`, **M** `/model`, **U** `/undo`, **R** `/redo`, **D** `/diff`, **T** `/theme`, **P** the palette, **E** `$EDITOR`. The next key counts for 2 seconds; `/keys` lists them all ([Themes and keybinds](#themes-and-keybinds)). |
| **Ctrl+P** | The command palette: every command and a few actions (edit in `$EDITOR`, attach the clipboard's image, next mode); type to filter, Enter to run. |
| **Ctrl+V**, paste | Paste an image: Ctrl+V reads a picture from the clipboard (`osascript` on macOS, `wl-paste` or `xclip` on Linux, PowerShell on Windows); pasting or dragging an image file's path attaches the file, named in the text (`@pasted-image-1.png`). Pasted text keeps its line breaks (bracketed paste) and isn't sent until Enter. What goes with the next message is listed under the prompt (`+ shot.png, $ npm test`). |

| Command | What it does |
| --- | --- |
| `/help` | Every key and command. |
| `/model`, `/mode` | Pick the model or the permission mode from a menu (also `/ask`, `/auto-edit`, `/full-auto`). |
| `/plan <task>`, `/approve` | Read only and propose a plan; then carry it out. |
| `/compact` | Folds the work so far into a [checkpoint](#compaction) now. |
| `/goal <goal>` | [Goal mode](#goal-mode). |
| `/new`, `/clear` | A new session. |
| `/sessions` | This folder's sessions, newest first; pick one to switch to it (a running one keeps running). |
| `/undo`, `/redo` | `/undo` takes back the last message you typed with the host's [rewind](#rewind): the conversation and its file changes (the conversation only, with a note, when there was no checkpoint), and puts the message back in the box. `/redo` is the host's [Redo](#rewind): it puts back what `/undo` (or a rewind in the app) took, files as they were then, until something new happens in the session. |
| `/diff` | The [diff viewer](#the-full-screen-interface): changed files as a tree and each file's diff. |
| `/theme` | Pick a theme: `auto` (follow the terminal), the built-ins or yours; saved in `~/.neuralgtr/ngtr.json`. |
| `/language` | Pick `ngtr`'s language: **Automatic** (the terminal's) or one of the seven; it changes at once and is saved in `~/.neuralgtr/ngtr.json`. `/language de` picks one without the menu. |
| `/keys` | The leader key and every binding, yours over the defaults, and what was wrong in `ngtr.json`. |
| `/btw <question>` | A [side question](#side-questions-in-code) about the session, also while it works, answered by its model in a panel; not added to the session. Esc closes it. |
| `/plugins` | The [plugins](#plugins) found for this folder, whether each is on, and their hooks. |
| `/phone` | Pair a phone or browser to follow and answer this run's sessions: a QR code and link (`/phone watch`, `/phone full` for that access), `/phone list`, `/phone remove <name>` ([remote.md](remote.md#from-ngtr)). |
| `/share` | A read-only link to this session on the account's service ([Code session links](sharing.md#code-session-links)); needs `ngtr login`. `/share --diffs` includes the changed lines, `/share` again updates the link, `/share off` ends it. |
| `/browser` | Connect your own browser ([browser-extension.md](browser-extension.md#connecting-the-desktop-app-and-ngtr)): shows a pairing code, or the connected browser. `/browser pair` pairs another one; `/browser <task>` does a task in it. |
| `/review`, `/test`, … | Skills: the built-ins and the project's. |

### Themes and keybinds

`ngtr` reads `~/.neuralgtr/ngtr.json` at start and on `ngtr reload` (`desktop/cli/prefs.ts`). Each field is optional,
and `ngtr` keeps fields it doesn't know when it saves:

```json
{
  "theme": "light-contrast",
  "language": "auto",
  "leader": "ctrl+x",
  "keys": { "leader g": "/goal", "f5": "/diff", "alt+n": "tab-new", "leader d": null },
  "syncSessions": true,
  "connectThroughAccount": true
}
```

- **`theme`:** `auto` (the default: dark or light from the terminal's background), `dark`, `light`, `dark-contrast`,
  `light-contrast`, or one of yours. `/theme` sets it. `NGTR_THEME=<name>` wins for one run.
- **`language`:** `auto` (the default: the terminal's) or a language's id, such as `de` or `pt-BR`. `/language` sets it.
  `--language <id>` wins for one run.
- **Your themes** are files in `~/.neuralgtr/themes/<name>.json`: `{"base": "dark" | "light", "description": "…",
  "colors": {"accent": "#ff8800"}}`. A theme starts from its base palette and changes the colours it names. The keys
  are `muted`, `faint`, `accent`, `ok`, `error`, `warn`, `code`, `onColor`, the mode colours `ask`, `auto-edit`,
  `full-auto` and `plan`, and the backgrounds `panel`, `panel2`, `add`, `del` and `sel`. Values are `#rrggbb`. A
  theme with your name replaces a built-in one.
- **`syncSessions`:** signed in, copy `ngtr`'s sessions to your account ([sync.md](sync.md#code-sessions)). On unless
  set to `false`.
- **`connectThroughAccount`:** with `syncSessions`, list `ngtr` in your account while the full-screen interface runs,
  so a browser of the account can **Continue on …** its sessions; each browser is asked about in the terminal
  ([remote.md](remote.md#from-ngtr)). On unless set to `false`.
- **`leader`:** the leader key, Ctrl+X by default. Ctrl+C, Enter and Esc can't be the leader.
- **`keys`:** a key, or `leader <key>` for a key pressed after the leader, mapped to a line run as if you typed it
  (`/undo`, `/plan write tests`, `!npm test`) or to an action: `palette`, `editor`, `paste-image`, `next-mode`,
  `redraw`, `scroll-up`, `scroll-down`, `tab-new`, `tab-next`, `tab-prev`, `tab-close`. `null` removes a default.
  Keys are written like `ctrl+o`, `alt+n`, `shift+tab`, `f5` or `leader n`. Ctrl+C, Enter and Esc keep their meaning,
  and a plain letter can only be bound after the leader, so typing isn't taken over.

Something wrong in the file (bad JSON, a key ngtr can't read, an unknown action, a colour that isn't `#rrggbb`) shows
as a note at start and in `/keys`, and the rest of the file still applies. A file that isn't valid JSON is never
overwritten: `/theme` and `/language` then apply only for that run and say why.

### Installing ngtr from npm

`npm run cli:pack` (`desktop/scripts/pack-cli.mjs`) builds `ngtr` and packs it as the npm package `@neuralgtr/ngtr`:
one bundled file and no dependencies, Node 22 or later. It is on npm, and in the Homebrew tap ([Homebrew](desktop.md#homebrew)):

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

To try a build before publishing it, install the file: `npm install -g ./build/neuralgtr-ngtr-<version>.tgz`.

Publishing happens in CI when a release is published ([Publishing a release](desktop.md#publishing-a-release)), through npm's
trusted publishing. The package carries the app's licence (`AGPL-3.0-only`, [Licensing](../../AGENTS.md#licensing)).

## In your editor: ngtr acp

`ngtr acp` runs NeuralGTR Code inside an editor that speaks the
[Agent Client Protocol](https://agentclientprotocol.com): Zed, JetBrains IDEs and others. The editor starts it and shows
the replies, tool calls, diffs and questions in its own agent panel. The agent, its tools, sandbox and models are
`ngtr`'s own, so `ngtr login`, `ngtr models add` and the project's `AGENTS.md` and permission rules all apply.

**Settings → Code → Use Code in your editor** in the desktop app has the configuration to copy.

Zed, in its `settings.json`:

```json
{ "agent_servers": { "NeuralGTR": { "type": "custom", "command": "ngtr", "args": ["acp"], "env": {} } } }
```

JetBrains, in `~/.jetbrains/acp.json` (**Add Custom Agent** in the AI chat opens it):

```json
{ "agent_servers": { "NeuralGTR": { "command": "ngtr", "args": ["acp"] } } }
```

If the editor doesn't find `ngtr`, give its full path (`which ngtr`, on Windows `where ngtr`). `ngtr`'s own options go in
`args` too, such as `"--model"`.

| In the editor | What it does |
| --- | --- |
| New, load, resume, list, close, delete a session | `ngtr`'s own saved sessions of that folder, shared with the terminal |
| Prompt, with text, files, resources and images | One turn, streamed: words, reasoning, the plan (the agent's todo list), tool calls and their diffs |
| Permission question | The whole command, script or what an MCP server's tool is given, then **Allow once**, always allow that command or tool until NeuralGTR stops, allow all edits and commands in the session (Auto-edit), or **Deny**. A cancelled or failed question is a no. |
| Mode | Ask, Auto-edit, Full auto, Plan |
| Model, variant | From `ngtr models` |
| Slash commands | Skills, custom commands, `/goal`, `/compact` |
| Cancel | Stops the turn |
| MCP servers the editor sends | Connected for that session only |

What stays out of the editor: a value typed for a command ([Secrets](#secrets)) is refused, and a project's plugins and MCP
files that weren't approved yet stay off until you run `ngtr` in that folder once. Computer access isn't offered.

Code: `desktop/cli/acp.ts` (the protocol, on the official TypeScript library), `acp-updates.ts` (the host's events as the
editor's updates), `projects.ts` (the folders one process works in, shared with `ngtr serve`).

## Settings

**Settings → Code** (`web/src/components/chat/code-settings.tsx`, stored by `web/src/lib/agent/code-settings.ts`)
holds Code's defaults; changes apply from the next message. Signed in, they follow the account to your other computers
([sync.md](sync.md#what-syncs)), except permissions for new sessions, computer access and your own permission rules,
which stay on each computer:

| Setting | Default | What it does |
| --- | --- | --- |
| Permissions for new sessions | Ask first | The mode a new session starts in. |
| Computer access in new sessions | On | Whether new sessions offer the computer tools (still asked about every time). |
| Instructions for every project | none | Your own rules, sent after the project's `AGENTS.md` (which wins where they differ); for one project, use `.neuralgtr/AGENTS.local.md`. |
| Steps per message | 60 | Model calls for one message before it stops and waits (5–300). |
| Usage limits | off | Tokens per turn, tokens and dollars per session ([Usage limits](#usage-limits)). |
| Keep the prompt cache warm | off | Keep-alives before the provider's prompt cache runs out ([Cache warming](#cache-warming)). |
| Sound / Notification when Code needs you | On / On | [Attention](#attention): when a session waits for your answer or finishes while you look elsewhere. |
| Subagents / steps per subagent | On / 30 | The `task` tool, and how far one helper goes. |
| Limits on subagents | 2 levels, 24 per message, no token cap | How deep they nest, how many start and the tokens they use together ([Subagents of subagents](#subagents-of-subagents)). |
| Sessions that work together | On | The project board, messages between sessions, held files and [helper sessions](#helper-sessions). |
| Web search in Code | On | `web_search` and `fetch_url`. |
| Checkpoints | On | A checkpoint before each message, for rewind. |
| Subfolder instructions | On | A subfolder's `AGENTS.md` added to tool results. The root `AGENTS.md` is always read first. |
| Project map | On | A short map of the project's main files and declarations in the prompt when a session starts ([Project map](#project-map)). |
| Format after edits | On | Run the project's own [formatter](#formatters) on files the agent writes. |
| Check after edits | On | Add the project's [language server](#diagnostics-after-edits) errors and warnings to the result. |
| Hooks / your hooks | On / none | Run [hooks](#hooks); yours are edited here and saved to `~/.neuralgtr/hooks.json`. |
| MCP servers / your servers | On / none | Offer tools from [MCP servers](#mcp-servers); yours are edited here, their secrets encrypted. |
| Show apps from MCP servers | Off | Lets a server show [its own page](#mcp-apps) for a result, in chats and Code. |
| Plugins | none | Your [plugins](#plugins): review and turn on, or turn off. |
| Browser extension | not paired | Pair your Chrome with the app so chats and Code can use it: by itself when the extension and the app are signed in to the same account, or with a code ([browser-extension.md](browser-extension.md#connecting-the-desktop-app-and-ngtr)). |
| Phones and browsers | none | Pair a phone or browser through a relay to follow Code from it: watch only, answer and steer, or full control of the Code workspace ([phone.md](phone.md), [remote.md](remote.md)). |

**Settings → Responses → Send with** (Enter, or ⌘/Ctrl+Enter) applies to Code's box too. The sandbox, the
project paths and the computer-access question are not settings: they stay fixed in the desktop app.

## What is built

- **Tools** (`desktop/src/code/tools.ts`): `read_file` (numbered lines, ranges), `list_dir`, `glob`,
  `grep` (ripgrep when installed), `edit_file` (exact string replace), `write_file`, `run_command`
  (sandboxed, timeout, the whole process group stopped on **Stop**), `git_status`, `git_diff`, plus
  `update_todos` (the task list over the composer), `propose_plan` (plan mode) and `task`
  ([subagents](#subagents)).
- **Sandbox (macOS, Linux and Windows, off by default, per project):** with it on, commands run under `sandbox-exec`
  on macOS, bubblewrap on Linux or a restricted token on Windows, with a policy made per project (`projectPolicy` in
  `desktop/src/code/rules.ts`, tested against the real sandbox; [The sandbox on Linux](#the-sandbox-on-linux),
  [The sandbox on Windows](#the-sandbox-on-windows)): writes only
  inside the project, temp folders and `/dev`; no reads of private folders (`~/.ssh`, `~/.gnupg`,
  `~/.aws`, the keychains, browser profiles, the app's own data, …); network is on for new projects;
  with **Network for commands** turned off, only loopback (on Windows, after a one-time setup by an administrator, [The sandbox on Windows](#the-sandbox-on-windows)). With the sandbox off (and on Linux without bubblewrap) commands run
  as you; the [mode](#permissions) decides what is asked.
- **git inside the sandbox too** (when it is on): the agent can write `.git/hooks` and `.git/config`, so the app's
  own git calls (status, diff, the lists of files and changes, commit) run sandboxed with `core.fsmonitor=false`; a hook
  planted by the agent can't escape.
- **Checkpoints** (`desktop/src/code/snapshots.ts`): before each message, a snapshot of the working
  tree in a separate git folder under the app's data (`<userData>/snapshots/`), never in the user's
  history; works in folders that aren't git repos. Restore removes files added since and puts the
  rest back.
- **Context:** a long session is compacted into a checkpoint before it reaches the model's window
  ([Compaction](#compaction)); old tool output is shortened as well (`fitMessages`); every call the
  model made gets a result, even when it was stopped.
- **Prompt:** no identity claims (the user may pick an external model), the platform, the sandbox and
  network state, the mode, the date, and the project's `AGENTS.md`.

Limits today: no language-server diagnostics,
browser preview, images as input, or headless `neuralgtr` command yet; the
[target](#target-as-capable-as-the-best-coding-agents) keeps them in scope.

## Compaction

So a session can run for hours, the work so far is folded into a **checkpoint** when the next call
would bring it near the model's window (`web/src/lib/agent/compaction.ts`):

- **When:** written in the background from 80% of the limit on, while the agent keeps working
  (`earlyCompactAtChars`), so a step usually never waits for it. The limit is where the messages would
  leave less than 15% of the window free (at least 16K tokens, at most half the window), and never more than 400K
  tokens into a larger window (`MAX_FILLED`): on a 1M-token model every step would resend it all, slowly and at full
  price, and models follow long contexts less well; a step that
  reaches it before the checkpoint is done waits for that one (or starts one), at the start of the step,
  never in the middle of one. A checkpoint still being written when the turn ends lands before the turn
  is over; **Stop** cancels it.
- **When you ask:** `/compact` in the app and `ngtr` folds the work so far at once, for example before a new task in
  the same session. It waits for no size, needs the session to be idle, and says so when there is nothing to fold.
- **What it keeps:** the same sections as a long chat's summary ([web.md](web.md#context)):
  objective, requirements, decisions, at most 15 files that matter, what is done, and what is open
  or blocked with the next move, at most about 700 words (`lib/chat/checkpoint.ts`). After it, the
  model gets the checkpoint, the user's own messages word for word and the latest step whole, in
  place of everything before.
- **Updated, not rewritten:** the next compaction is given the checkpoint so far and the work
  since, and keeps what still holds.
- **Fits itself:** the work since the last checkpoint is given up in steps until the prompt fits:
  tool outputs clipped, then left out (the calls stay), then only the messages.
- **In the transcript:** a line says **Summarizing earlier work…** while it runs, then
  **Earlier work summarized** with the checkpoint one click away; the sidebar says
  "Summarizing earlier work". A try that failed says nothing: the session goes on.
- **Any model:** the reply is read forgivingly and kept as free-form notes when it has no
  sections. When the model writes none, the app writes the checkpoint itself from the session (the task, the files
  changed, the commands run), so the context is freed either way.
- **Always fits:** each request is also fitted to the window by its real size (`lib/chat/fit.ts`: the system prompt, the
  tools and the messages, with the characters per token learned from the model's own counts), older tool outputs first.
  Subagents don't compact, but their requests are fitted the same way.
- **A model on your computer** writes its checkpoint between steps, from the prompt it has already read, so it doesn't
  read the whole session twice.

## Pictures in a long session

Every request sends the session again, so a task that takes many screenshots would pass a provider's limits and pay for
old pictures at each step. A request carries the newest pictures only: at most 20, and at most 12 million characters of
picture data (`web/src/lib/agent/pictures.ts`). An older one is replaced by a line saying it was left out, and the agent
can take or open it again. The agent's own go before the ones you attached, and they go in batches, so the
[prompt cache](providers.md#prompt-caching) starts over rarely.

A provider with a lower limit refuses the request. The loop then sends it again with fewer pictures, down to none, and
keeps to that for the rest of the turn, so a session never gets stuck on its own screenshots.

## Subagents

The `task` tool hands a self-contained question to a **subagent**: a fresh agent on the same model
with its own context, which searches and reads the project and returns a short report. The main
agent uses it only when the user asks for subagents or parallel research, and otherwise searches
itself; several `task` calls in one reply run at the same time, and the next step waits for all of them.

- **Read-only by default:** a subagent gets only the reading tools (`read_file`, `list_dir`, `glob`, `grep`,
  `git_status`, `git_diff`), never edits, commands, task lists or plans; it may start [readers of its own](#subagents-of-subagents).
  The loop runs only tools the model was offered (`runAgent` in `web/src/lib/agent/loop.ts`), so a
  call to any other tool fails instead of running. That also covers an edit in plan mode. Because
  it only reads, it is offered in every mode, plan mode too, and never asks for approval.
- **Own context:** it sees its task and the project's `AGENTS.md`
  (`subagentSystemPrompt` in `web/src/lib/agent/prompt.ts`), not the conversation. Only its last
  reply goes back to the main agent; its tool output stays out of the main context. It stops after
  30 steps and reports what it has.
- **In the transcript:** the call shows as **Subagent: …** with its step count. Opened, it lists
  the subagent's steps and then its report. **Stop** stops subagents too, along with their
  commands' process groups.
- **Continued:** every report ends with the subagent's id (`sa-…`). A later `task` call with `resume` set to it
  gives that subagent more work: it starts from everything it did before (its earlier steps, from every call with
  that id), with the new prompt after them, and its card shows only the new steps. An editing one goes on on its
  own branch (`code:task-worktree` with `branch`, only an `ngtr/task-…` branch that isn't checked out elsewhere). A
  subagent still running (in the background, say) can't be resumed until it reports (`taskRun` in `loop.ts`).
- **Which one:** `agent` names the subagent (`explore` reads, `edit` edits, or one of your
  [custom agents](#custom-agents)); without it, `explore`, or `edit` with `edit: true`.

## Subagents that edit

A `task` call with `edit: true` gets a subagent that changes files, in its own git worktree, so it can't
step on the main agent or another subagent. The main agent uses it only when you ask for parallel or
separate work on independent parts.

- **Always asked:** the call shows an approval card with the subagent's task, in every mode, full-auto
  too, and **Always** doesn't turn it into a standing yes. Plan mode refuses it, and so does a project
  that isn't a git repository with a commit.
- **Its own worktree:** the desktop app makes a checkout on a new branch `ngtr/task-…` from what the
  session is on (a worktree session's branch included; `code:task-worktree` in
  `desktop/src/code/host.ts`). The subagent gets the editing tools (files, commands, git reads, web),
  but no plans, questions, task list, commits or branch switches of its own. Its commands
  ask as the main agent's do: in **Ask** mode, a subagent's command is refused with a note instead
  of stopping for you.
- **Ends in a branch:** when it finishes, its changes are committed on the branch ("Subagent: …";
  `finishTaskWorktree` in `desktop/src/code/worktrees.ts`) and the checkout is removed. The report
  names the branch and the files; the main agent (or you) merges it with `git merge` after reading
  the diff (`git_diff` with the branch as `ref`). A subagent that changed nothing leaves no branch.
- If the app quits while one runs, its checkout stays under `~/NeuralGTR Code/.worktrees/`; remove it
  with `git worktree remove`.

## Subagents of subagents

A subagent may hand a part of its task to subagents of its own, so a wide question can be split where it turns out to be
wide. By default that is two levels: the main agent's subagents, and theirs.

- **One allowance for the whole tree** (`web/src/lib/agent/subagent-tree.ts`): how many levels, how many subagents and how
  many tokens count per message, over every level together, and are set in **Settings → Code → Limits on subagents**. The
  same object is handed down the tree, so starting one from somewhere else never gives a fresh allowance. The
  [usage limits](#usage-limits) hold too, since the steps of every level count for the session. In
  [goal mode](#goal-mode) each round gets the allowance of one message.
- **Never more than its parent:** a subagent's subagent only reads. It gets no tool its parent doesn't have, every
  refusal that holds for the parent (deny rules, the parent agent's own rules, plan mode) holds for it, and a
  `task(...)` rule of any agent above it can only take away. An editing one is refused: you approve each of those, and a
  subagent has no way to ask you. One started by an [editing subagent](#subagents-that-edit) reads that one's worktree.
- **Stopping** a subagent, or the turn, stops everything below it, with the calls that are running.
- **In the transcript:** the steps of a subagent's subagent are under its `task` step (`sub`), and `subagent.parent` names
  the one that started it. They can't run in the background, and only the one that started them can resume them.

### The subagent tree

While subagents work, a line over the message box says how many; it opens to the tree
(`components/code/subagent-tree.tsx`), which is also in the [Inspector](#inspector)'s **Overview**. It shows who started
whom, which agent each one is, what it is doing now, its steps and tokens, and whether it is working, waiting for your OK,
done, failed, stopped or declined.

**Stop** next to a subagent ends that one, everything it started and the calls they are running
(`session.stop-subagent` in the [agent protocol](agent-host.md)). Its siblings and the turn go on, and the agent is told that
you stopped it, so it doesn't start it again: at once for one in the turn, at the next step or message for one in the
background. A paired device with full control can do the same.

## Subagents in the background

A `task` call with `background: true` (read-only or `edit: true`) doesn't hold up the turn: the call returns at
once, the subagent's steps keep showing under it, and the main agent goes on with other work. The agent host runs it
(`startBackground` in `web/src/lib/agent/host.ts`), so it keeps going after the turn ends.

- **Told when it ends,** like a [background command](#tools): its report reaches the agent once, at its next step,
  or with your next message if the session is idle then. The card says **Running in the background**, then
  **Ended** with the report. An editing one still ends in a branch to merge.
- **Asked the same way:** an editing one is approved like any `edit: true` call; plan mode refuses it.
- **At most 4** run at once in a session (`MAX_BACKGROUND_SUBAGENTS`); a fifth call is refused with a note. A
  subagent never takes the main turn's steering messages or background endings.
- **Stopping** the session's turn stops them too, and so does deleting the session. If the app quits while one
  runs, its card shows **Stopped**.

Probed 2026-11-26 with "find every use of mean() in the background while you add a docstring": Gemma, Qwen 3.8
and Mistral started it in the background, made their own edit meanwhile, and didn't poll for it (they did once the
note told them to use `read_background`, which is now said only after a command ends).

## Custom agents

An agent is a Markdown file: `.neuralgtr/agents/<name>.md` in the project, or `~/.neuralgtr/agents/<name>.md` for
every project (the project's wins on a name). The file name is its name; the body is its instructions, added after
`AGENTS.md`; front matter sets the rest (`web/src/lib/agent/agents.ts`, files found by `listAgents` in
`desktop/src/code/skills.ts`, `code:agents`). They are read fresh every message, like skills.

```markdown
---
description: Reviews a diff for bugs and missing tests; changes nothing.
mode: subagent
model: claude-sonnet-x#deep
steps: 40
rules:
  - deny run_command
  - deny task(*)
---
Read every changed file in full. List findings by severity with path:line.
```

| Key | What it does |
| --- | --- |
| `description` | Required for a new agent: how the main agent knows when to start it (it is listed in its prompt). |
| `mode` | `subagent` (started with `task`), `main` (a session runs as it) or `both` (the default). |
| `model` | Its model id, with a [variant](#model-variants) if wanted (`id#deep`); unset, the session's. A subagent on another model gets only its variant's settings, not the session model's own options. |
| `steps` | Its step limit per message (at most 200); unset, the session's (or 30 for a subagent). |
| `rules` | [Permission rules](#permission-rules), placed after yours and before the team's. `task(<name>)` rules (wildcards allowed) say which subagents it may start; the last match decides. A **project's** agent file keeps only its `deny` rules: a repository never grants itself anything. |
| `edit` | `true`: a subagent that edits in its own worktree, like `edit` (always asked first). |

- **Main agents:** the **Agent** menu in the composer (shown when there is one) picks the agent a session runs as
  (`session.set` with `agent`, kept with the session): its instructions, model, rules and step limit apply from the
  next message. One whose file is gone is reported and the session runs as the default agent.
- **Subagents:** the main agent's prompt lists the subagents it may start, by name and description, and it starts
  one with `task` and `agent`. `task(<name>)` rules from the project, you, the running agent and the team are checked
  before anyone is asked; a refused one never starts.
- **Built-ins:** `explore` (reads), `edit` (edits in a worktree) and `plan` (**Plan** mode, [Permissions](#permissions)). A file of the
  same name changes what it sets (instructions, model, rules, steps) and keeps the built-in's mode.
- A broken file (a bad `mode`, a line in `rules` that isn't a rule, no `description`) is reported once in the
  session; the other agents still work.

## Model variants

A variant is a named preset of request settings over a model's own: **Fast** (`reasoning_effort: low`, replies up
to 4,096 tokens) and **Deep** (`reasoning_effort: high`, up to 32,768). Pick one per session in the composer's
variant menu (`session.set` with `variant`), per agent (`model: id#deep`), or wherever a model id is taken:
`id#deep` in a turn's model runs that turn with it, and the session keeps the plain id. `ngtr --model id#deep`
splits it itself and sets the session's variant ([ngtr for scripts](#ngtr-for-scripts)). A variant in the model id wins over the session's (`MODEL_VARIANTS`, `splitModel` in `agents.ts`). A
provider that has no reasoning effort ignores it.

## Target: as capable as the best coding agents

One app: the chats on one side, the **Code** section on the other. The Code section is not a
light helper; the bar is the leading coding agents today (owner, 2026-11-25). Built in phases,
but every piece below is in scope:

- **Sessions:** many coding sessions, each tied to a folder, running at the same time; each can
  get its own git worktree so parallel tasks don't collide; sessions keep running in the
  background and can be resumed later.
- **Plan mode:** the agent explores read-only and proposes a plan; the user approves or edits it
  before any change.
- **Subagents:** the agent can hand searches, reviews or independent parts to sub-agents with
  their own context, and get the results back. Built: read-only research subagents
  ([subagents](#subagents)), subagents that edit in their own worktree
  ([subagents that edit](#subagents-that-edit)), and whole helper sessions a lead starts and merges
  ([sessions that work together](#sessions-that-work-together)).
- **Task list:** a live checklist of the agent's steps shown under its messages.
- **Extensions:** MCP servers (tools and data from other apps), custom slash commands and
  reusable skills per project or per user, hooks (run a script before or after a tool call, e.g.
  format or lint after every edit), and [plugins](#plugins) (typed hooks, themes and slots).
- **Project memory:** `AGENTS.md` instructions read automatically, plus memory the agent keeps
  per project.
- **Code review:** review the current diff, a commit, a branch or a pull request and report findings by
  severity (built: `/review`, [skills](#skills-and-slash-commands)).
- **Built-in tools beyond files:** integrated terminal (built, a real terminal: [Terminal](#terminal)), a browser preview of the user's dev server
  the agent can open, click and screenshot, language-server diagnostics (type errors) after edits (built:
  [Diagnostics after edits](#diagnostics-after-edits)),
  images and screenshots as input.
- **Long tasks:** context compaction so a session can run for hours, checkpoints at every step,
  rewind to any point.
- **Git and GitHub:** branches, commits, pull requests, reading CI results and fixing failures (built: the
  [git tools](#git), `/pr`, `/review`, `/fix-ci`, `/resolve-conflicts`, [project checks](#project-checks); staging
  hunks in the Changes view is left, [#86](https://github.com/NeuralGTR/NeuralGTR/issues/86)).
- **Headless mode:** the same agent from a `neuralgtr` command in the terminal, for scripts and CI.

## Tools

The agent's tools (`web/src/lib/agent/tools.ts`; the file, git and command ones run in the main
process, `desktop/src/code/tools.ts`):

| Group | Tools |
| --- | --- |
| Read | `read_file` (also [pictures and PDFs](#pictures-and-pdfs)), `read_files` (up to 20 files or ranges in one call, each under a `==> path <==` header; 500 lines of each by default), `outline` (a file's functions, classes, types or headings with line numbers, by line patterns for JS/TS, Python, Go, Rust, the JVM languages, Swift, C/C++, Ruby, PHP, shell, Markdown, CSS and SQL; `desktop/src/code/outline.ts`), `list_dir` (with `depth` up to 5, the folders inside too, at most 1,000 entries; dependencies and builds listed but not opened), `glob`, `grep`, `git_status`, `git_diff` (the uncommitted changes, or with `ref` a commit, a range such as `main...ngtr/task-1`; `stat` for a file summary), `git_log`, `git_blame` (who last changed each line of a file or a range of it, and in which commit; 200 lines by default, 1,000 at most), `search_sessions` ([finding past work](#finding-past-work)), `skill` ([skills](#skills-and-slash-commands)), `read_terminal` (your [terminal](#terminal)) |
| Edit | `edit_file` (exact string replace, which smaller models handle best; the same text on both sides is reported as "no change needed", not a failure, so a model doesn't loop re-reading an edit it already made; when the text isn't found exactly, the usual slips are forgiven if the match is still unique: line numbers copied from `read_file`, CRLF, trailing spaces, other indentation (the new text takes the file's), `\n` written as an escape; otherwise the error shows the closest lines to copy from; `replaceExact` in `desktop/src/code/rules.ts`; every Code request turns the server's DRY repeat penalty off (`dry_multiplier: 0`), since it pushes the model away from text already in the context and so bends copied `old_string`s), `multi_edit` (several replacements in one file, all or none), `apply_patch` ([several files in one patch](#apply-patch)), `write_file`, `move_file`, `delete_file` (a file or an empty folder) |
| Run | `run_command` (sandboxed, with a timeout; one still running at its timeout moves to the background instead of being killed, unless all 5 background slots are taken; with **Network** off, a download or install that fails, or any failure that names a DNS or connect error, gets a note saying the network is off and retrying won't help, `networkBlocked` in `desktop/src/code/rules.ts`), `start_background` / `read_background` / `stop_background` (dev servers and watchers, same sandbox, at most 5, stopped when the app quits), `git_branch` (list, switch or create), `git_commit` (exactly the files named, or everything; see [Git](#git)) |
| Web | `web_search`, `fetch_url`, run on our server like in chats ([web.md](web.md#tools)) |
| Show | `show_artifact` (a page, picture, document or diagram the agent made, as a card you open; [artifacts](#artifacts)) |
| Make | `generate_image`, `generate_video` (with your own provider, saved in the project; only when one of your providers makes them; [pictures and videos](#pictures-and-videos)) |
| The page | `update_todos`, `task` ([subagents](#subagents); `edit: true` for [one that edits](#subagents-that-edit)), `propose_plan`, `ask_user` (a question with clickable choices; the turn ends and the answer comes as the next message), `run_script` ([code mode](#code-mode); off by default), `request_secret` ([secrets](#secrets)) |

Reads that need no OK (`read_file`, `read_files`, `outline`, `list_dir`, `glob`, `grep`, the git reads, `web_search`,
`fetch_url`, `reference`, `search_sessions`, `skill`) run at the same time when a reply asks for several, up to 8 at
once; any other call waits until the reads before it are done, so an edit or command always follows them in order
(`PARALLEL_READS` in `web/src/lib/agent/loop.ts`). The agent's browser and MCP tools stay one at a time. The prompt
asks for independent reads in one reply, `read_files` for files it already knows, `list_dir` with `depth` and
`outline` on long files, so a task takes fewer steps.

`glob` leaves out what git ignores (`.gitignore`, `.git/info/exclude`, your global excludes file), from one
`git ls-files --ignored --directory` call; so does `grep` where it runs without ripgrep (ripgrep respects them itself).
`list_dir` still lists everything, ignored folders included, so the agent can see they are there.

Plan mode gets the reading, web and page tools only; read-only subagents get the reading and web tools. A
screenshot from computer access is sent to the model as an image after the tool results. Pull requests
go through your own `git push` and GitHub CLI (`gh`) as commands (`/pr`, `/fix-ci`; [Git](#git)).

Any tool call that fails the same way a second time in one turn (same tool, same arguments, same output) gets a
note that repeating it won't help; a third try of that exact call isn't run (`sameFailures` in
`web/src/lib/agent/loop.ts`). Your next message starts the count again.

Calls are repaired before they run, against the tool's own schema, with the same module chats use
([web.md](web.md#tool-call-repair)): arguments sent as a JSON string, numbers and booleans written
as text, `null` for an optional field, a field a closed schema doesn't have, another harness's tool
name (`bash` → `run_command`). Only fixes the schema makes unambiguous are applied; anything else
is the tool's error to report, and the repaired call is what the next request carries.

Long results are kept whole. A command, `git_diff`, a background command's new output, an MCP
tool's result and a computer command now come back up to 8M characters instead of being clipped at
30K (`WHOLE_OUTPUT` in `desktop/src/code/rules.ts`); the page cuts what the model reads at about
2,000 lines / 50 KB and keeps the whole text in the browser for 7 days with `read_output`, which
reads lines by `offset` or lists the ones that match a pattern (`lib/tools/tool-output.ts`).
`read_file` and `read_output` results are never cut and saved again.

### Git

The git tools run `git` in the project with a fixed argument list (no shell), in the sandbox when the project has it
on, and with the repository's `core.fsmonitor` ignored (`git` in `desktop/src/code/tools.ts`). What they do beyond
plain git:

- **Commits.** `git_commit` is asked about every time, in every mode. With `paths` it commits exactly those files
  (`git add -- paths`, then `git commit -- paths`), so changes you staged yourself stay out of it. The project's commit
  hooks run as for any commit (pre-commit, commit-msg; in the sandbox when it is on), with up to 5 minutes for them.
  When the commit doesn't happen, the result says why and tells the agent to fix what the hook reports, or check what
  a formatter hook changed, and commit again, never with `--no-verify`. The prompt asks for messages in the style of
  the project's recent commits (`git_log`). **Commit all** in the Inspector's **Changes** tab commits everything with
  your message.
- **History.** `git_log`, `git_diff` with `ref` (a commit shows its message and changes) and `git_blame`, so the agent
  can find why code is the way it is before changing it.
- **GitHub.** Pull requests, issues and CI runs go through the GitHub CLI (`gh`) as commands: `/pr`, `/review <PR>`,
  `/fix-ci` ([skills](#skills-and-slash-commands)). `gh` uses your own sign-in, and needs the network (on by default;
  in the sandbox, the project's **Network** switch).

#### Merge conflicts

When a merge, rebase, cherry-pick or revert stops, `git_status` adds what git's short status doesn't say: which
operation is in progress (by the file git leaves in its folder, `MERGE_HEAD`, `rebase-merge`, ...), the files with
conflicts, how to resolve them, and the command that finishes the operation, plus the one that abandons it, which
the agent is told to ask about first (`statusNote` in `desktop/src/code/tools.ts`). `/resolve-conflicts` walks the
agent through it.

#### Git commands that are always asked

A command that throws work away or rewrites history is asked about every time, in every mode (full auto too) and
whatever the allow rules say, like a commit (`riskyGit` in `web/src/lib/agent/git-safety.ts`, checked by
`needsApproval`): a force push (`--force`, `--force-with-lease`, a `+refspec`), deleting a remote branch, `reset
--hard`, `clean -f`, a rebase (but not `--abort`), `commit --amend`, `--no-verify` on a commit, merge or push,
`branch -D`, `checkout -- <files>`, `checkout .` or `restore` without `--staged`, `switch --discard-changes`, `stash
drop` and `stash clear`, deleting a tag, `filter-branch`, `filter-repo`, `reflog expire`, `gc --prune` and `worktree
remove --force`. These can't be undone from the app's checkpoints, and a push reaches other people.

The command line is read with the parser the permission rules use, so the git command is found after `cd x &&`,
inside `bash -c '…'`, after git's own options (`git -C dir -c k=v rebase`) and by full path. A line the parser can't
read is split on whitespace and shell separators, which may ask more often but never misses one. Automations have no
one to ask, so they never run these, and a subagent that edits leaves them to the main agent. The prompt also tells
the agent never to use them unless you asked for exactly that.

### Project checks

At a session's start (and again after a compaction, like the [project map](#project-map), so the prompt stays the
same between), the desktop app reads the project's config files at its root and puts the commands they define for
tests, linting, type checks, formatting and builds in the system prompt, under **Project checks**
(`web/src/lib/agent/project-checks.ts`, read by `projectChecks` in `desktop/src/code/tools.ts` over `code:project-checks`;
`ngtr` reads them the same way):

| File | Commands |
| --- | --- |
| `package.json` | its `test`, `lint`, `typecheck`, `format`, `build`, `check`, `ci` scripts and their `test:*` / `lint:*` variants, run with the package manager its lock file names (`npm`, `pnpm`, `yarn`, `bun`; else `packageManager`), each with the script's own command |
| `deno.json` | its check tasks, `deno test`, `deno lint`, `deno fmt --check` |
| `Makefile`, `justfile` | its `test`, `lint`, `check`, `fmt`, `build`, `ci`, ... targets |
| `pyproject.toml` | `pytest`, `ruff check .`, `ruff format --check .`, `mypy .`, `pyright` when it names them, through `uv run` or `poetry run` when the project uses them |
| `Cargo.toml` | `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check` |
| `go.mod` | `go test ./...`, `go vet ./...`, `gofmt -l .` |

At most 16 lines. Links aren't followed and files over 256 KB are skipped. The prompt tells the agent to run these
rather than guess, a narrower one while it works and the full one before it finishes, and that `AGENTS.md` wins
where it names other commands. A subagent that edits gets them too. Nothing runs by itself: the agent runs them with
`run_command`, asked as your mode asks.

### Apply patch

`apply_patch` adds, changes, moves and deletes several files in one call, in the patch format some models are
trained on (`*** Begin Patch`, `*** Update File: path`, hunks of ` ` / `-` / `+` lines, `*** Add File`,
`*** Delete File`, `*** Move to`, `*** End Patch`). It is forgiving where the meaning is still clear: a code fence
or an `apply_patch <<'EOF'` heredoc around it, missing Begin/End lines, blank context lines without their space,
line numbers copied from `read_file`, line-end spaces or indentation that differ (a block indented more than the
file gets the file's indentation), and unified diffs as `git diff` writes them (`desktop/src/code/patch.ts`). A
patch sent to `write_file` instead is refused, not written into the file, unless the file is a `.patch` or `.diff`. Each hunk is found by its context lines (after its `@@` line when that names a line
of the file), never by line numbers.

It is all or nothing: every path is checked inside the project first (symlinks out of it refused, like every
file tool), and an added file that exists, a deleted or moved-onto file that doesn't fit, the same file twice, or
a hunk that doesn't match refuses the whole patch before anything is written, with an error that names the hunk
and the line to copy from. It is an edit tool, so it is asked about like `edit_file` and runs in the same main
process with the same checkpoints. The formatter runs on every file it wrote, and the tool card shows each
file's diff. Calls that send the patch as plain text or under another field name are repaired to `patch`.
Probed 2026-11-26 with "add docstrings and a README in one apply_patch call": Gemma and Qwen 3.8 applied it the
first time, gpt-oss once the copied line numbers and extra indentation were forgiven; Mistral sent the patch to
`write_file` (now refused with a pointer to `apply_patch`).

### Artifacts

`show_artifact` shares something the agent made for you to look at rather than read in the diff: a one-file
`.html` page, an `.svg`, a `.md` document, a `.mmd` Mermaid diagram, or a picture (`.png`, `.jpg`, `.gif`, `.webp`).
The agent writes the file in the project first, then shows it; the session gets a card with its name and path, and
**Open** shows it in the preview panel beside the session (the same sandboxed frame as previews in chats,
`web/src/lib/visuals/preview.ts`; Markdown is drawn the way replies are).

- The card keeps the file as it was when shown (`artifact` on the tool item), so it still opens after the file
  changes or the session moves to another computer; showing it again after a change adds a new card. A text file
  can be at most 1 MB, a picture 4 MB (`showArtifact` in `desktop/src/code/tools.ts`).
- Only files inside the project, through the same path checks as `read_file`; it only reads, so it is never asked
  about. It isn't offered to subagents. The content isn't sent back to the model, only a line saying it was shown.
- In `ngtr` the transcript shows "Shared <name> (<path>)"; open the file yourself.

### Search

`grep` runs [ripgrep](https://github.com/BurntSushi/ripgrep), which every desktop package carries (`resources/bin/rg`,
MIT, with its license beside it), so search is fast and the same on every computer. The build is the project's own
release, pinned with its SHA-256 per system and processor in `desktop/ripgrep.json`; `npm run ripgrep` fetches it for
`npm start`, and the `make` scripts for each package. The npm `ngtr` uses an installed one, looked for only in fixed
places and never on `PATH`, where a project could put its own first. Without any, and for a pattern ripgrep's engine
doesn't take (look-around, backreferences), a slower search in TypeScript answers (`walkGrep` in
`desktop/src/code/tools.ts`). A path that doesn't exist and a pattern that can't be read come back as errors, not as "no
matches".

### Pictures and PDFs

`read_file` opens a picture (`.png`, `.jpg`, `.gif`, `.webp`, up to 8 MB) as something the model looks at, scaled down as
an attachment is, and a PDF (up to 20 MB) as its text, page by page (`desktop/src/code/media-files.ts`). So the agent can
check the screenshot a test left, a mock-up in the repo or a spec. A model that can't see pictures is told so instead. A
PDF with no text in it (a scan) says that. On a [cloud computer](#sessions-on-a-cloud-computer) pictures can't be opened.

### Pictures and videos

When one of your providers makes pictures or videos (OpenAI, xAI or Google Gemini; prices, caps and how a call
runs are in [Image and video generation](web.md#image-and-video-generation)), the session offers
`generate_image` and `generate_video`. The agent host asks the app's server for it the same way it asks for
model replies, then saves the file in the project with `write_media` (`desktop/src/code/tools.ts`: only `.png`,
`.jpg`, `.webp`, `.gif` or `.mp4`, inside the project, at most 60 MB), at the path the model gave with the file's
real extension, or `media/<words of the prompt>-<id>.<ext>`. A picture up to 4 MB is also shown as an artifact
card.

- Each call costs money and writes a file, so it is an edit: asked about in **Ask** mode, left out in **Plan**
  mode, never given to subagents, and never offered in automations.
- The provider is the session model's own connection when it makes that kind, else the first of yours that does.
- `ngtr` offers them too and prints where the file was saved.

When a background command ends (one started with `start_background`, or a command moved there at its
timeout), the agent is told at its next step, once, with the exit code (`backgroundEnded` in
`desktop/src/code/tools.ts`, asked for over `code:background-ended`), so it doesn't poll `read_background`.
A command that ends while the agent is idle is reported with your next message.

## Secrets

When a command needs a key or a token, the agent asks for it with `request_secret` instead of having you paste it into
the chat. You see the name (`NPM_TOKEN`) and the reason, and type the value into a masked box in the app or `ngtr`.

- **The model never gets the value.** It goes from the window straight to the main process
  (`desktop/src/code/secrets.ts`), which sets it as an environment variable for this session's `run_command` and
  `start_background`. The agent sees only the name, and uses `$NPM_TOKEN`.
- **Kept in memory only**, for that session, until you delete the session or quit the app. It isn't saved, synced or
  logged, and other sessions, hooks, MCP servers and formatters don't get it.
- **Hidden in what comes back:** where a command prints the value, plainly or in a common encoding, the agent and the
  transcript get `[secret NPM_TOKEN]`.
- **Always asked**, in every permission mode and whatever the [rules](#permission-rules) say. A name that would change
  how commands run (`PATH`, `NODE_OPTIONS`, `LD_*`, `GIT_*`, …) is refused.

What it doesn't do: a command that has the secret can still send it somewhere or write it to a file, and one that changes
the value first can print it unrecognized. Approve such commands with that in mind, and prefer a key with few rights.
A value is one line of at least 6 characters.

Only where you are at the computer: a paired phone can decline but not answer, and `ngtr --plain`, automations and cloud
sessions don't have it.

## Retries

Every model call follows the same rules (`web/src/lib/agent/loop.ts`, `web/src/lib/chat/api-client.ts`):

| What happened | What the agent does |
| --- | --- |
| A rate limit, a busy server or a lost connection **before any of the reply came** | Waits and sends the same step again ([Retries](web.md#retries)): the time a rate limit names, else about 1, 2, 4, 8 s with jitter, within a fixed budget per kind (8 rate-limit waits, 4 server waits, an hour without a connection). The waiting line says what it is waiting for. |
| No answer at all for 5 minutes | Cut off as hung and sent again, twice at most. Nothing more for 2 minutes once the reply started counts as a cut (next row). |
| The stream is **cut after text arrived** | Keeps the text, asks the model to continue exactly where it stopped (`CONTINUE_NOTE`), and joins the two parts into one reply, so the history reads as if it was never cut. The same with every provider: an Anthropic stream that breaks reaches the page as a cut too, while an error Anthropic sends inside the stream (overloaded, a bad request) is an error (next rows). A cut while a tool call was being written (its JSON can't be continued), or with only reasoning so far, sends the step again instead. At most 3 cuts per step (`MAX_STEP_RETRIES`); the next one is shown as the error. |
| The prompt is longer than the model's window (`contextOverflow`; the size estimate is rough) | Learns the real size from the error, writes a checkpoint of the history, and sends the step again, fitted tighter each time (`MAX_OVERFLOWS` tries). Only if even that doesn't fit does it stop, saying to pick a model with a larger window or start a new session. |
| Any other error (a bad key, a refused request) | Shown at once, not retried. |

Every retry stays in the transcript: a reply that needed one shows **Retried once** (or **Retried n times**) with what
happened each time, and `ngtr` prints them in a faint line under the reply. A background reply that was lost is
followed by its id, never sent twice.

At the step limit, one more turn runs with
tool calls off (`STEP_LIMIT_NOTE`, `web/src/lib/agent/loop.ts`) and says what is done, what is left and
what to do next, instead of the session stopping. Its tools stay listed with `tool_choice: "none"`, so the
provider's [prompt cache](providers.md#prompt-caching) still matches; a call the model makes anyway is dropped.

## Usage limits

**Settings → Code → Usage limits** caps what the agent may use (`web/src/lib/agent/limits.ts`). Each is off until you
set it:

| Cap | Counts |
| --- | --- |
| **Tokens per turn** | Tokens read and written since your last message (hook and goal rounds are part of the same turn). |
| **Tokens per session** | Every step of the session. |
| **Dollars per session** | Every step at the [model catalog](providers.md#model-catalog)'s list price (cached input at its cache price). Models without a price, such as our hosted ones and local models, count nothing here. |

The counts are the providers' own (the same numbers as the Inspector and `ngtr stats`), subagents' steps included;
a step whose provider sent no count isn't guessed. Past 80% of a cap a line above the message box says how much is
used. At a cap, the turn stops before its next model call (never during a tool call) with a message that says which
cap and what to do: send a message for a new turn, start a new session, or raise the cap. A goal run stops as
blocked. In `ngtr` the same caps are `--max-turn-tokens`, `--max-session-tokens` and `--max-cost`.

## Cache warming

**Settings → Code → Keep the prompt cache warm** (off by default; `web/src/lib/agent/cache-warm-machine.ts` and
`cache-warm.ts`) keeps the provider's [prompt cache](providers.md#prompt-caching) alive while a session waits for
your next message. Anthropic's cache lives 5 minutes from its last use and OpenAI's 5 to 10, so a message sent after a
short break would otherwise pay to write the whole conversation into the cache again.

With it on, the agent host sends the session's last request again as it was, with a one-token reply, at 90% of the
cache's lifetime (every 4.5 minutes). The reply is thrown away and nothing is added to the session. It:

- runs only for providers whose cache lifetime is known (Anthropic and OpenAI connections), and only for the main
  agent's requests (not a subagent's or a goal check);
- never sends while a real request runs, and drops a keep-alive in flight when one starts;
- stops 30 minutes after the last real request (6 keep-alives at most, never more than 8 per request);
- stops after a cache miss (less than half the prompt read from the cache), a failure, a keep-alive with no token
  count, or one that hasn't answered in 60 seconds;
- doesn't send past the session's [usage limits](#usage-limits), and isn't used when thinking is on for the request
  (Anthropic needs room for a longer reply then, and turning thinking off would change the cached prompt).

**Cost.** Each keep-alive is billed as a cache read of the prompt plus one output token, at the provider's prices:
Anthropic charges 0.1× the input price for cache reads (writing the cache costs 1.25×), and OpenAI 0.1×–0.5× depending
on the model. A 100K-token conversation on a model with a $3 per million input price costs about $0.03 per
keep-alive, at most $0.18 for the 30 minutes, against $0.375 to write the cache again. Keep-alives aren't added to the
session's token counts or cost.

## Code mode

On by default (turn it off in **Settings → Code → Code mode**). The agent gets `run_script`, which runs a short
JavaScript program in QuickJS (WebAssembly) instead of one tool call per step. It is for work that would
otherwise take many calls one after another: reading a dozen files, grepping and reading each hit, the same
edit in many files.

The script has no file system, network, process or timers of its own: the only things it can reach are
`tools.<name>(args)`, `console.log` and its return value. Every `tools.*` call is a tool call of its own, made
in the order the script asks for it, and goes through the same deny rules, same-failure stop, permission mode,
sandbox and formatter as a direct call. A call that needs the user's OK shows its own card under the
`run_script` card, asked one at a time; a denied or failed call throws inside the script, where the model can
catch it. The model sees only what the script logs and returns, not each call's output; the card keeps the
whole script and each call for you to read.

Limits: 40 calls, 5 seconds of the script's own time (time spent waiting on a tool call or an approval isn't
counted), 64 MB and 20 KB of log. It can't call `task`, `ask_user`, `propose_plan`, `update_todos`,
`read_output` or itself. The engine lives in the desktop app's agent host process, never in the page
(`lib/agent/script.ts`, `lib/agent/node/script-engine.ts`), so a web browser never offers the tool.

### MCP tools in Code mode

An MCP server can bring dozens of tools, and each one's description would otherwise go with every message. With
Code mode on and more than 8 of them in all, [MCP servers](#mcp-servers)' tools aren't sent as tools (up to 8 are, since a
smaller model calls a tool it sees more surely): the `run_script` description lists them in
a short catalog (each tool's arguments and first sentence; just the names past about 6,000 characters), and a script
calls them as `await mcp.<server>.<tool>({ ... })` (`mcp["my-docs"].lookup(...)` for a name with a dash).
`describeTool("server.tool")` returns a tool's full description and arguments, and `describeTool("server")` lists a
server's tools. Each call is a tool call of its own, with the same deny rules, approvals (a tool the server marks
read-only isn't asked about), hooks and server forms as a direct call.

To keep a server's tools listed one by one (a server the model should reach for without writing a script), name it
in **Settings → Code → MCP servers listed directly** (shown while Code mode is on). Plan mode still gets only the
read-only tools, and a tool a deny rule turns off isn't in the catalog either (`lib/agent/mcp-script.ts`).

Every MCP tool call, in Code mode or not, carries the Code session's id in the request's `_meta`
(`"neuralgtr/sessionId"`), so a server's own logs can group one session's calls. It's a random id; nothing about you
or the conversation goes with it.

## Permissions

- Modes: **ask** (default: reads free, edits and commands asked), **auto-edit** (edits and
  commands free; deletes and MCP tools that act asked), **full auto** (also deletes and MCP tools free). The modes
  work the same with the sandbox on or off. Commits and [computer access](#computer-access) (`run_terminal` and
  the other computer tools) are asked in every mode.
- [Permission rules](#permission-rules): one allow/deny list, the project's rules then yours then your team's, last match wins.
- The sandbox, off by default and turned on per project ([Turning the sandbox on or off](#turning-the-sandbox-on-or-off)):
  writes limited to the project folder and temp; network on by default for commands (installs and downloads
  work), with a per-project switch to turn it off.
- `git_commit` is asked every time, in every mode (the agent commits only when you asked for one), and
  `delete_file` unless the session is in full auto. Listing branches with `git_branch` is free; switching is
  asked like a command (so free in auto-edit and full auto).
- Never runs outside the chosen folder without asking ([Computer access](#computer-access) asks for every
  call); never pushes to the default branch by itself.

## Turning the sandbox on or off

The sandbox is off by default (owner's decision, 2026-11-26): commands run as you, like in your own terminal.
Turn it on for a project with **Sandbox for commands** in the project's **⋯** menu, or the **Sandbox** switch
in the Inspector. Turning it off again is asked in the desktop app's own dialog, so neither the page nor the
agent can do it alone; turning it on doesn't ask. A project's worktree sessions follow it, and its terminal and
language servers start again with the new setting. In `ngtr`, pass `--sandbox`.

| | Sandbox off (default) | Sandbox on |
| --- | --- | --- |
| **Where commands run** | as you, like your own terminal | `sandbox-exec` (macOS), bubblewrap (Linux) or a restricted token (Windows), limited to the project and temp folders |
| **Your keys** (`~/.ssh`, keychains) | readable, so signed commits and `git push` over SSH work | unreadable |
| **Network** | always (the **Network** switch has no effect) | the project's **Network** switch |
| **Asking** | by [mode](#permissions) and [permission rules](#permission-rules) | the same |
| **Covers** | the agent's commands, git, hooks, formatters, the Code terminal | the same, all sandboxed |

Commands get the trimmed environment either way (no app or provider keys), and MCP servers keep their own
sandbox. With the sandbox off, **Auto-edit** and **Full auto** run any command without asking, so a prompt
injection in a file or web page could run one as you; pick **Ask first** or turn the sandbox on for code you
don't trust. In an automation the agent never runs commands in a project with the sandbox off, by the setting as each command starts, and never a script in a page of the agent browser, since no one is watching.

## The sandbox on Linux

On Linux the sandbox is [bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`, the tool Flatpak uses),
from the distribution's package (`sudo apt install bubblewrap`, `sudo dnf install bubblewrap`). The app looks for
it only in `/usr/bin`, `/usr/local/bin` and `/bin`, never on `PATH`, and checks once per launch that it can start
(some systems forbid the user namespaces it needs; Ubuntu 24.04's own package is allowed). Without it the
**Sandbox** switch says the sandbox isn't available, and commands run as you.

The same policy as on macOS (`bwrapArgs` in `desktop/src/code/rules.ts`) becomes mounts: the whole file system
read-only, the project, temp and a worktree's git folder writable on top, each private folder (`~/.ssh`, `~/.aws`,
browser profiles, the keyring, the app's own data, …) covered by an empty folder, and a fresh `/dev` and `/proc` in
a process namespace of its own. One difference: with **Network for commands** off, a command gets a network of its
own with only its loopback, so it can't reach a server on this computer either (Seatbelt can tell those apart).
Local MCP servers and [computer access](#computer-access) commands use it too, with their own policies. Inside the
[Flatpak](desktop.md#flatpak) it is the computer's own bubblewrap, started through `flatpak-spawn --host`.

## The sandbox on Windows

On Windows a command runs with a **restricted, low-integrity copy of your own sign-in** (a restricted token, as
browsers use for their sandboxed processes), started by a small helper the app ships, `ngtr-sandbox.exe` (Rust,
`desktop/native/sandbox-win/`), the way bubblewrap is started on Linux:
`ngtr-sandbox [--no-network] --write DIR --read DIR --read-file FILE -- PROGRAM ARGS`. The app decides the policy
(`windowsSandboxArgs` in `desktop/src/code/rules.ts`); the helper applies it, and the app checks once per launch that
it can start a command. Commands run in `cmd.exe`. No administrator rights are needed, except once to turn the
network off ([Network off on Windows](#network-off-on-windows)).

| | How |
| --- | --- |
| **Writes** | only the project, a worktree's git folder and the command's own temp folder (`%LOCALAPPDATA%\NeuralGTR\SandboxTemp`; `TEMP` points there). Each write folder gets an access entry for a SID of its own and a low integrity label, once, so one project's command can't write another project's folder. Nothing else is labelled low, so nothing else can be written, whatever its permissions say. |
| **Reads** | what every user may read (Windows, Program Files) plus the tools on `PATH` (the folder above a `bin`, `cmd` or `Scripts` one, so Git's and Python's own files too) and `~/.gitconfig`. The folders above the project can be looked at, not listed (git checks each one). The rest of your user folder, so every key and credential folder, and other people's files stay unreadable: stricter than macOS and Linux, which read everything but the secrets. A `PATH` folder that is or holds your user folder, a drive, Windows or a secret is never granted. |
| **Network** | on, or off with **Network for commands** turned off: then the command runs as the sandbox account, whose network a Windows Firewall rule blocks, loopback excepted, as on Linux ([Network off on Windows](#network-off-on-windows)). |
| **Processes** | every process the command starts is in a job that ends with it, like bubblewrap's process namespace. Privileges are dropped and an administrator's Administrators group only denies. |

Windows' own TLS (Schannel) refuses a restricted sign-in, so Windows' `curl.exe` can't open `https://` addresses in
the sandbox. Git is pointed at its OpenSSL backend (`http.sslBackend=openssl`, which Git for Windows ships) through
`GIT_CONFIG_*`, and Node, Python and npm bring their own TLS, so they work.

Programs are found on `PATH` only, never in the project folder (a repository's own `git.exe` can't stand in for git).
A `.cmd` or `.bat` program runs through `cmd.exe`. The folders keep their entries after a command (they are checked,
not added again, next time). Projects on drives without permissions (FAT, exFAT, some network shares) can't be
sandboxed: the command fails and says why. Local MCP servers use it too (their package caches, such as
`%LOCALAPPDATA%\npm-cache`, writable). [Computer access](#computer-access) commands, which may write anywhere, have no
Windows sandbox: Windows can't confine a command that may write anywhere without changing the whole disk's
permissions, so they run as you after you allow them, as without a sandbox.

### Network off on Windows

Windows can't take the network away from one of your own programs (the only way without administrator rights, an
AppContainer, can't open the `NUL` device that git and most tools open), but Windows Firewall can block every program
of one account. So the first time you turn **Network for commands** off on Windows, the app explains this in a dialog
and, after **Set up**, Windows asks for an administrator once (`ngtr-sandbox --setup`, `account.rs`). That makes:

- a local account, **NeuralGTRSandbox**, hidden from the sign-in screen, with a random password that is kept only in
  your local app data, encrypted for your Windows account (DPAPI; `%LOCALAPPDATA%\NeuralGTR\sandbox-account`);
- two Windows Firewall rules, **NeuralGTR Code sandbox: no network** (outbound) and **no incoming network**, that
  block that account and the sandbox's own SID, so they hold for the restricted processes it starts.

From then on a command with the network off runs as that account: the helper grants the account the same folders
(the project, its temp folder, the tools on `PATH`), starts itself again as the account, and that run restricts the
account's own token the same way, so writes, reads and processes follow the table above. Servers on this computer
(loopback) stay reachable. If Windows Firewall is off (or another firewall replaced it), the rules do nothing, so
those commands are refused with a message rather than run with the network. Until the setup is done, the app's own
git calls keep the network, as commands did.

To remove the account, its profile and the rules, run `ngtr-sandbox.exe --remove` (in the app's `resources\bin`
folder; Windows asks for an administrator). `--status` says whether it is set up. CI sets it up, checks every row of
the table with the network off, and removes it on a real Windows machine (`tests/sandbox.rs`).

## Permission rules

One list of **allow** and **deny** rules decides what the agent may do without asking and what it may never do
(`web/src/lib/agent/policy.ts`). It is made of three parts, read in this order:

| Part | Where you edit it | Kept |
| --- | --- | --- |
| **The project's rules** | Inspector → **Permission rules**; **Always allow** on a command or MCP tool adds one | This app's storage on this device, never the project's `.neuralgtr/` folder, so a repository can't allow itself anything |
| **Your own rules** | **Settings → Code → Permission rules**, for every project | Settings on this device |
| **Your team's rules** | The [managed policy](#managed-policy) file | Where only an admin can write |

**The last rule that matches a call decides it.** So your own rules win over a project's, and a team's over both.
With no matching rule, the [permission mode](#permissions) decides.

- **Allow** skips the question in any mode. Commits, merges of helper sessions, subagents that edit,
  [computer access](#computer-access) and the user's own browser are still asked (a rule never covers them; computer
  access's own dialog can remember an exact command, [Remembered approvals](#remembered-approvals)).
- **Deny** refuses the call in every mode, full auto included, and the agent is told which rule refused it and whose
  it is. A deny on a tool's name also keeps the tool away from the model, unless a later rule could still allow some calls.

A rule is `allow` or `deny`, then a target:

| Target | Matches | Example |
| --- | --- | --- |
| A command | Commands the agent runs (`run_command`, `start_background`, and `run_terminal` for deny rules) | `npm test`, `git push *` |
| `command(…)` | The same, written out; use it for a program named like a tool | `command(grep -r TODO)` |
| A tool name, `*` wildcards | Any tool: Code's own, MCP tools (`mcp__server__tool`), the browser, computer access, web tools | `delete_file`, `mcp__github__*`, `browser_*` |

A deny on `browser_click` or `browser_type` covers `browser_eval` too, as a script in a page can click and type; a later allow that
names `browser_eval` gives it back.

A command rule without `*` matches as a word prefix (`npm test` covers `npm test -- -u`, not `npm testing`); `*`
matches any text, and a trailing ` *` also matches nothing (`git status *` covers `git status` and `git status -s`).
A rule can't contain `;`, `&`, `|`, `$` or redirects, and you can't write `*` alone (that is what the modes are for; a
team can). Typing a rule that is already there moves it to the end.

### How commands are read

Commands are read with a shell parser (`web/src/lib/agent/shell-parse.ts`), in the shell they run in: Bash or Zsh on
macOS and Linux, cmd.exe on Windows, and PowerShell where a command starts it (`pwsh -Command …`). It splits a line
into every simple command that will run: through `;`, `&&`, `||`, pipes, subshells, `$(…)`, backticks, process
substitution, `bash -c '…'`, `cmd /c …`, `find -exec`, script blocks and wrappers such as `sudo`, `env`, `timeout` and
`xargs`, skipping `VAR=value` settings, comments and the text of a quoted heredoc.

- **A deny rule** looks at every one of those commands, also by the program's base name (`/usr/bin/git push` is
  `git push`) and, on Windows, by its other names (`rm *` covers `Remove-Item`, `del` and `erase`). A part known only
  when the command runs (`$X`, `$(…)`, a glob, `{a,b}`) counts as anything: `git $SUB` is refused by `deny git push`.
- **An allow rule** must cover every command in the line (`npm test && npm run lint` runs without asking when both
  are allowed). A `cd` into a folder inside the project needs no rule of its own; after a `cd` anywhere else, or with
  output written to a file (`> out.txt`; `/dev/null` and `2>&1` are fine), the mode decides. A run-time part is
  covered only where the rule already covers whatever it becomes (`ls *` covers `ls $DIR`; `git status` doesn't cover
  `git status$X`).
- **A line it can't read for sure** (`eval`, `Invoke-Expression`, a quote or bracket that's never closed, a heredoc
  that never ends or runs `$(…)`, `case`, a function definition, an encoded PowerShell command, a `bash -c` script
  built at run time, very deep nesting) isn't covered by any allow rule, and it is refused whenever any deny command
  rule is in force, since that rule might apply to what can't be seen. The agent is told why, and to run it as plain
  commands.

The project's rules from before this list (two lists, **Allowed without asking** and **Never run**) are read into it
once, the allow rules first, so a deny still wins as it did. Deny rules keep the agent off commands; they aren't a
security boundary (a script the agent writes to a file and then runs is a new command the rules can't see into): the
sandbox is, when it is on. The desktop main process checks the team's rules again with the same code
(`desktop/src/managed-policy.ts` imports `lib/agent/policy.ts`).

## Managed policy

A team's admin can fix rules for every machine with one JSON file that users can't loosen
(`desktop/src/managed-policy.ts`, tested in `managed-policy.test.ts`; the web side in
`web/src/lib/managed-policy.ts`). It lives in a folder only an administrator can write, and the app never
writes it:

| System | File |
| --- | --- |
| macOS | `/Library/Application Support/NeuralGTR/managed-policy.json` |
| Windows | `%ProgramData%\NeuralGTR\managed-policy.json` |
| Linux | `/etc/neuralgtr/managed-policy.json` |

```json
{
  "version": 1,
  "commands": { "allow": ["npm test"], "deny": ["git push *", "curl *"] },
  "modes": ["ask", "auto-edit", "plan"],
  "sandbox": "required",
  "tools": { "deny": ["browser_*", "mcp__*", "run_terminal", "delete_file"] },
  "rules": ["allow mcp__docs__*", "deny command(npm publish)"],
  "providers": { "allow": ["anthropic", "custom"], "endpoints": ["https://llm.corp.example"] }
}
```

Every key is optional:

| Key | What it fixes |
| --- | --- |
| `commands.allow` | Commands that run without asking: `allow` [permission rules](#permission-rules). |
| `commands.deny` | Commands that never run: `deny` rules; `*` alone blocks every command. |
| `rules` | Permission rules written out, after the keys above: `"allow mcp__docs__*"`, `"deny command(npm publish)"`. A later rule wins, so a team can turn a group of tools off and one back on. |
| `modes` | The permission modes users may pick. Others aren't offered, and a session set to one runs in Ask (or the first allowed mode). |
| `sandbox` | `"required"`: every project's commands, hooks, formatters, language servers and terminal run in the sandbox, and it can't be turned off. Where this computer has no sandbox (Linux without bubblewrap), they don't run at all. |
| `tools.deny` | Tool names never offered or run, with `*` wildcards: Code's tools, MCP tools (`mcp__server__tool`), [computer access](#computer-access) (`run_terminal`, `read_computer_file`, ...), the browser (`browser_*`), and the chat tools (`web_search` also stops the app's own searching, `run_python`, ...). |
| `providers.allow` | The [provider](providers.md) kinds users may connect (`openai`, `anthropic`, `deepseek`, `gemini`, `xai`, `openrouter`, `custom`); others aren't offered and existing ones aren't used. |
| `providers.endpoints` | For `custom` connections and local models: the origins allowed. |
| `organization` | A domain (`example.com`): the team's settings are also fetched from its `.well-known` address ([below](#team-settings-from-a-url)). |
| `url` | Instead of `organization`: the full `https://` address of the team's settings. |

**Where it's enforced:** the main process reads the file (again whenever it changes) and checks it on every
project tool call (`run-tool.ts`, which `ngtr` shares), MCP call, computer-access call, browser call and on the
sandbox switch. The agent host reads it every turn to clamp the mode, add the rules and hide turned-off tools from
the model. The bundled server gets it as `NEURALGTR_MANAGED_POLICY` at start (set last, so no env file can replace
it) and drops providers it doesn't allow, and refuses turned-off web tools; a change to `providers` applies after a
restart. The page only shows it: **Settings → General → Managed by your organization** lists what it fixes, and
mode pickers and the provider list leave out what it doesn't allow.

**A broken file fails closed:** a file that exists but can't be read, isn't valid JSON, or has a key or value the
app doesn't know turns every tool and external provider off (Plan mode only) until the admin fixes it, and
Settings says why. No file means no policy. `ngtr` follows the same file for tools, commands, modes and the
sandbox; its models come from the web app it talks to, which the policy doesn't change.

### Team settings from a URL

Instead of copying a full policy to every machine, the admin's file can just name the organization, and the
policy is fetched from there (`desktop/src/managed-policy.ts`):

```json
{ "organization": "example.com" }
```

That reads `https://example.com/.well-known/neuralgtr/managed-policy.json`. Write `"url": "https://..."`
instead for another address. The fetched policy has the same format as the file, without `organization` or `url`.

- **When.** The app fetches it at start, before the bundled server reads the policy (waiting 5 seconds at most),
  and then every hour, sending the last `ETag` so an unchanged policy isn't downloaded again. Only `https://` is
  used, with a 200 KB limit. The address may be on the company network, since only the admin's file names it.
- **The last copy.** The last good copy is kept next to the file (`managed-policy.remote.json`) when the app may
  write there, else in `~/.neuralgtr/`. It stays in force while the address can't be reached or answers
  something invalid, and **Settings → General → Managed by your organization** shows when it was fetched and why
  the last fetch failed. Until a first copy is fetched, the policy is the locked one (Plan mode, no tools, no
  external providers), with a message saying so.
- **The file comes last.** The fetched rules go first and the file's own rules after them, so a rule in the
  file decides. Modes and providers are only what both allow, and either can require the sandbox. A copy in your
  home folder could be edited, but that can only remove the fetched rules, never the file's. Rules that must hold
  even offline against a user who edits their own files belong in the file itself.
- `ngtr` uses the copy the app last fetched.

## Sessions kept to this computer

Each session's Inspector has an **Other devices** switch, on by default. Turned off, the session is **only on this
computer**: it isn't synced to the account ([sync.md](sync.md#code-sessions); a copy already there is removed), and
paired phones and browsers neither see it nor reach it, whatever their access: no remote command, steer, answer or
notification ([remote.md](remote.md#what-stays-on-the-computer)). Only the computer changes it: the switch is hidden in a
paired browser's workspace, and the host refuses a device's `session.set` with `local` (`keepLocal` in
`web/src/lib/pairing/remote-guard.ts`). The session keeps working as before on the computer.

## Sessions on a cloud computer

Built behind `NEURALGTR_CLOUD_SESSIONS` in the desktop app (off by default). In a new session, **Local** / **Cloud** in
the message box picks where its tools run. **Cloud**, offered when the app is signed in to an account with cloud
coding, copies the project's public repository at one commit into a disposable sandbox for up to 30 minutes, after a
notice that says what the provider sees. The agent loop and the model stay on this computer; the file, git and command
tools run in the sandbox (commands in its own command sandbox, network off), under the session's permission mode, and
nothing that would touch this computer is offered. A banner shows the time left and **Stop and delete**; the changes
are deleted with the sandbox. Details and the threat model:
[cloud-coding.md](cloud-coding.md#sessions-on-the-cloud-computer).

## Computer access

Coding work often needs the rest of the computer: installing a tool with `brew` or `npm -g`, `git push`
with your SSH key, a file in `~/Downloads`, a command in another folder. **Computer access** lets the model
do that when you ask, in a Code session and in normal chats. It is **on by default** in the desktop app (never
on the web, never in shared chats): the native dialog below, asked for every call, is the safeguard, so there
is no separate switch to flip first.

| Where | How to turn it off |
| --- | --- |
| A Code session | **Inspector → Overview → Project → Computer** (per session) |
| Chats | **Settings → Chat → Computer access** |

The model gets four tools: `run_terminal` (a zsh command, in a folder you can name; the project folder
in Code, your home folder in chat), `read_computer_file`, `list_computer_dir` and `write_computer_file`
(full paths, `/...` or `~/...`). Five more act on the desktop (`desktop/src/code/extras.ts`): `open_url`
(http or https only, no credentials in the URL, in your default browser), `read_clipboard` and
`write_clipboard` (text), `take_screenshot` (the main screen, sent to the model as an image; macOS asks for
Screen Recording the first time; while [screen control](#screen-control) is on, its `screen_screenshot` is offered
instead, so there is one way to see the screen and it asks only as that setting says) and `notify` (a desktop notification, at most 5 a minute). The first four are
asked in the same dialog; a notification isn't. Plan mode gets only the ones that look
(`read_computer_file`, `list_computer_dir`, `read_clipboard`, `take_screenshot`).

**Every call asks you first, in a native dialog from the app** (`computer:tool` in
`desktop/src/code/host.ts`), showing the exact command and folder or the file. The dialog belongs to the
main process, not the page, so nothing in the page (a prompt injection in a repo file or a web page, a bad
reply) can skip it, and no mode or permission rule covers these calls. **Don't allow** is the default
button. For reading, you can tick **Don't ask again for files in this folder**; for opening a link, the clipboard
and a screenshot **Don't ask again for this**; and a command or a write has **Always run this command** and **Always
allow writing this file**, which cover only that exact command in that folder, or that exact file. All are kept until
you remove them ([Remembered approvals](#remembered-approvals)); any other command or file is asked.

Because these calls are always asked, the agent is told (in its prompt and in `run_terminal`'s description) to
use them only for what the project tools can't do: commands inside the project go through `run_command`
(sandboxed, run without asking in **Auto-edit** and **Full auto**) and commits through `git_commit`, never `run_terminal` with a
`cd` into the project. A model that ignores this gets the dialog, not a silent run.

What stays blocked:

- **Keys and credentials** (`PRIVATE_HOME_PATHS`: `~/.ssh`, `~/.aws`, `~/.config/gh`, browser profiles,
  Keychains, the app's own data, ...) can't be read, listed or written by the file tools, symlinks
  included. On macOS and Linux, commands run in the sandbox with a policy (`computerPolicy`) that can write anywhere
  and use the network like you, but can't read or change those folders. For a command that needs them
  (`git push` over SSH, `docker`, `kubectl`), tick **Let this command use my keys and credentials** in
  its dialog; that one command then runs without the profile.
- Commands get the same allowlisted environment as the agent's (`commandEnv`): no provider keys,
  tokens or `NEURALGTR_*` values.
- **Not in shared chats**, and when you share a chat by link or with people, computer calls keep their
  one-line summary but never their output (`shareableField` in `web/src/lib/sharing/types.ts`).
- On Linux the same policy runs in bubblewrap ([The sandbox on Linux](#the-sandbox-on-linux)). On Windows, and Linux
  without bubblewrap, there is none for these commands ([The sandbox on Windows](#the-sandbox-on-windows) says why):
  they run as you after you allow them; the file tools still refuse the secrets folders.

In the transcript a call shows as a card ("Ran in Terminal: brew install jq", "Read ~/notes.txt") that
opens to its output, with **Asking you in a dialog…** while the dialog is open. A chat runs up to 12
rounds of calls per message.

## Remembered approvals

Questions that come back for the same thing offer a **Don't ask again** box, and what you tick is kept in the app's own
data (`remembered-approvals.json`, `desktop/src/code/remembered.ts`), never in a project's `.neuralgtr/` folder, so a
repository can't grant itself anything. **Settings → Chat → Allowed without asking** lists them, each with **Remove**,
after which it is asked again.

| Question | What ticking the box remembers |
| --- | --- |
| Computer access reads a file or lists a folder | that folder and its subfolders, for `read_computer_file` and `list_computer_dir` |
| `run_terminal` (**Always run this command**) | that exact command text in that exact folder, with your keys only if you ticked them that time; `echo hi` doesn't cover `echo hi there` or the same command elsewhere |
| `write_computer_file` (**Always allow writing this file**) | that exact file |
| Open a link, read or write the clipboard, take a screenshot | that one action |
| An MCP tool in a chat that may change something ([MCP servers in chats](#mcp-servers-in-chats)) | that one tool |

Never offered: prefixes, patterns or whole folders of commands and writes (owner, 2026-12-10: per command only),
turning the sandbox off, a project's hooks and MCP files, and the folders and keys that stay blocked anyway. A
remembered command still runs under the same sandbox profile and environment as an asked one. Code's own tools follow its
[permission modes](#permissions) and [rules](#permission-rules), and screen control its own setting
([Screen control](#screen-control)). The list is decided in the main process (`approvals:list`, `approvals:forget`,
the window only: the agent host and paired devices can't read or change it).

## Screen control

Status: shipped, **on by default** wherever the input helper is installed (owner, 2026-11-30). The first use asks once.

Computer access reaches the terminal and files; **screen control** reaches the computer's apps. With computer access on,
chats and Code can take a screenshot and then click, type, scroll and press keys in an app, on macOS, Windows and Linux
(X11, and Wayland through the system's portal). Nothing needs to be turned on first. **Settings → Tools → Screen
control** turns it off or on again.

It works two ways. [Background app control](#background-app-control) (the `app_*` tools) uses one named app's window
while the user keeps working: the pointer, the keyboard and the app in front stay theirs. Whole-screen control (the
`screen_*` tools, below) takes over the screen, for tasks that span apps or an app that ignores background input.

**Every model works in the background unless it can't** (owner, 2026-12-07). The prompt (`SCREEN_PROMPT`) tells it to
always use the `app_*` tools and to treat the whole screen as a last resort, never a shortcut: only for a step the
`app_*` tools can't do (two apps at once, an app with no window in `app_list`, or an `app_*` call that failed or changed
nothing), saying why first and going back as soon as it can. Each `screen_*` tool's description starts with the same
rule, for models that read only the tool list, and every whole-screen picture's result reminds the model to switch
back (where background control works), so it holds for models that skip the prompt too.

The whole-screen tools are five standard ones (`web/src/lib/desktop/screen.ts`), offered with the computer tools only
while the app reports screen control on (`screen:status`: installed, and the user hasn't said no), so any model that
calls tools can use them:

| Tool | What it does |
| --- | --- |
| `screen_screenshot` | a picture of a screen (the main one by default), at most 1600 px wide, sent to the model as an image |
| `screen_click` | a click (left, right or middle; one, two or three times) at a point in the latest screenshot |
| `screen_scroll` | scrolls the window under a point, 1 to 20 steps in a direction |
| `screen_type` | types up to 2,000 characters into the app that has the keyboard |
| `screen_key` | a key or shortcut (`Enter`, `cmd+s`, `ctrl+shift+t`; `cmd` is Ctrl outside macOS) |

Plan mode gets only the tools that look: `screen_screenshot`, `app_list` and `app_screenshot`.

**Only a model that sees uses the screen.** Clicking at the right point needs the model to look at the screenshot
itself, so the screen tools go only to a model that reads images (`vision` in the model list):

- **Chats** offer them when the chosen model sees, or when one of our own models can't but our vision model is there
  (`screenModel` in `web/src/lib/chat/image-describe.ts`). When the text-only model reaches for the screen, the chat
  switches to that vision model, says so in the tool line, and asks the same question again on it. Since a text-only
  model often answers "I can't control your desktop" instead of reaching for the screen, a message that plainly asks
  for it ("control my desktop", "take a screenshot", "what's on my screen"; `asksForScreen` in
  `web/src/lib/desktop/screen.ts`) switches first, before that model replies; anything less sure is left to the
  model. A model from the
  user's own provider is never switched away from and never swapped for another provider: without vision it simply
  doesn't get the screen tools.
- **Code** offers them only when the session's model sees (`web/src/lib/agent/host.ts`); a model whose vision isn't
  known doesn't get them either. A session doesn't change model on its own.
- The [browser extension](browser-extension.md) is unchanged: it reads a tab as a text accessibility tree with refs, so
  text-only models work there as well as models that see.

**What is asked, and where.** Everything is decided in the main process (`desktop/src/code/screen.ts`, reached through
`computer:tool`), never in the page:

1. **The first use asks once** (owner, 2026-11-30): the first screen call ever shows **Let NeuralGTR see and use your
   screen?** in a native dialog (**Don't allow** is the default), and the main process keeps the answer in
   `screen-control.json` in the app's data folder. After **Don't allow** (or closing the dialog) the tools go off and
   nothing asks again; the model is told not to ask for it either. Turning on **Settings → Tools → Screen control**
   brings them back and counts as the same yes; turning it off ends a running screen control. A yes typed in the chat
   never counts, since a page or file the model read could fake one, and neither the agent host nor a paired device
   can change the setting.
2. **After that yes, asking the model to use your screen is the go-ahead** (owner, 2026-11-28): nothing more is asked.
3. With **Settings → Ask before using each app** on (kept by the main process in `screen-control.json` in the app's data
   folder), each start asks **Let NeuralGTR see and use your screen?** in a native dialog (**Don't allow** is
   the default), and the first click, scroll, typing or key in each app asks **Let it use** that app; the answer holds
   until screen control ends. Turning the setting on ends a running screen control, so apps are asked about again.
4. Some apps are refused either way, without asking (`screen-rules.ts`, matched on the app's name, program file and bundle):
   - **Password managers and the system's credential prompts** (1Password, Bitwarden, KeePassXC, Keychain Access,
     Passwords, macOS's SecurityAgent, Windows' credential and UAC prompts, ...): no input, and no screenshot while one
     is in front.
   - **Terminals** (Terminal, iTerm2, Windows Terminal, PowerShell, GNOME Terminal, Konsole, ...) and **system
     settings and process managers** (System Settings, Registry Editor, Task Manager, GNOME Settings, Activity Monitor,
     ...): read-only, so they show in screenshots but get no input. Commands go through `run_terminal`, asked one by one.
   - **NeuralGTR's own windows and dialogs**, so the model can't answer its own questions. Where both desktop apps are
     installed ([desktop-switch.md](desktop-switch.md)), each refuses the other's too, known by name (`isNeuralGtr`).

The input itself goes through `ngtr-input` (`desktop/native/input`), a small Rust helper that ships with the app. The main
process asks it which app is under the point (or has the keyboard), checks that app (and asks about it, if that's on), then sends the
action with that app's process id. The helper checks again right before it posts that the same app is still there, and
refuses if it isn't. NeuralGTR's own windows are those of the program that started the helper and of the one named with
`--app <process id>`. For the native app the same program also takes the pictures and draws the glow
([desktop-core.md](desktop-core.md#screen-control)).

**While it runs** the screen's edges glow and a NeuralGTR cursor glides to each point before the click, with a ripple
where it lands, as the [browser extension](browser-extension.md) does in a tab. A bar at the top of the screen offers
**Pause** and **Stop**, and **Esc** stops it from anywhere (a model's own Escape key still reaches the app). The glow and
the bar ignore the mouse, are kept out of screenshots, and run with no Node, no navigation and no permissions. Screen
control ends when the reply or Code turn that used it ends (`screen:done`, sent by the chat when its last running reply
ends and by the agent host when a turn ends): the glow, the bar and the Esc key go, and the NeuralGTR window comes back in
front with the answer. Otherwise it ends by itself after 2 minutes without a call; ending it forgets every app approval.
Background app control never took the screen, so a turn's end only closes its [live view](#the-live-view).

**Setting up on macOS.** macOS asks the user to allow two things: **Accessibility** (input, and seeing which app is
where) and **Screen Recording** (screenshots). When a screen tool finds one missing, the app window opens **Set up screen
control** (`web/src/components/chat/screen-setup-dialog.tsx`, also under **Settings → Tools → Screen control → Set up**): each
permission with its state, checked every moment and when you come back to the window, and **Open Settings**, which opens
that pane of **System Settings → Privacy & Security** with NeuralGTR already listed. For Screen Recording that listing
comes from asking macOS the documented way (`CGRequestScreenCaptureAccess`, through `ngtr-input`, which macOS counts as
NeuralGTR's own request): a screenshot attempt alone doesn't add the app on current macOS, which left nothing to switch
on. A permission that is still
missing is first cleared for NeuralGTR alone (`tccutil reset`, only its own bundle id): after an update with a new
signature, macOS keeps showing the old switch on while it no longer applies, and turning it on again does nothing. macOS applies a new Screen Recording
grant only after the app restarts, so the dialog then offers **Restart NeuralGTR**: a normal quit and relaunch (running
turns stop as on any quit, chats and sessions are saved), so nobody needs macOS's own **Quit & Reopen**, which ends the
app abruptly; the dialog says to choose **Later** there. The model is told the setup is showing and to wait for the user.
Windows and X11 need no permission; Wayland's portal shows its own dialog.

Each local build is signed ad hoc, so macOS sees every rebuild as a new app and its permissions have to be given again.
Builds signed with the Developer ID certificate ([builds](desktop.md#builds)) keep them across updates.

| Platform | Input | Which app is where |
| --- | --- | --- |
| macOS | CGEvent | the Accessibility hit test, `NSWorkspace` for the app in front |
| Windows | `SendInput` (per-monitor DPI aware) | the window stack (`EnumWindows`, cloaked windows skipped), the foreground window |
| Linux, X11 | XTest (a spare key for characters the keyboard map lacks) | the window manager's stacking list and active window (`_NET_WM_PID`) |
| Linux, Wayland | the RemoteDesktop portal (pointer, scroll, keys by keysym) | not available: every action is asked about |

### Background app control

The `app_*` tools work in one app the model names, in the background: nothing glows, the pointer doesn't move and the
keyboard stays with the app the user is in. They are offered with the screen tools, to the same models, under the same
first-use answer, refused apps and **Ask before using each app** (which asks **Let it use** the app **in the background?**
before its first picture).

| Tool | What it does |
| --- | --- |
| `app_list` | the apps with open windows, front to back, with their window titles and what each may be used for |
| `app_open` | starts an installed app, or asks a running one with no window for one, without bringing it forward ([Opening an app](#opening-an-app)) |
| `app_screenshot` | a picture of one app's window (its frontmost, or the one whose title is given), even when other windows cover it |
| `app_click` | a click at a point in that app's latest picture |
| `app_scroll` | scrolls the view under such a point |
| `app_type` | types into the app's focused field (up to 2,000 characters; a newline is Enter) |
| `app_key` | a key or shortcut in that app |

The model names the app as `app_list` shows it (`findApp` in `desktop/src/code/screen-rules.ts`: the exact name or
program first, then the only one that starts with or contains it). Points are kept as a place in the window, so a
window that moved since its picture is still clicked in the right spot. The picture comes from the system's window
capture (`desktopCapturer`), and `ngtr-input` lists the windows and sends the input, checking right before each action
that the window is still there and still the approved app's. NeuralGTR's own windows are never listed or used. It ends
by itself after 2 minutes without a call, forgetting the apps allowed; the chat's **Stop** ends the turn as usual.

How each system delivers input to one window without the user's pointer and keyboard:

| Platform | Click | Typing and keys |
| --- | --- | --- |
| macOS | the app's own Accessibility hit test: a button, checkbox, menu item or link under the point is pressed, a text field gets the cursor; anything else gets a click posted to the app's process for that window | the focused field's selected text is set (inserted at the cursor); fields that don't take it, and every key, get key events posted to the process |
| Windows | mouse messages posted to the child control under the point | characters (`WM_CHAR`) and key messages posted to the control with the app's focus |
| Linux, X11 | button events sent to the window under the point (`XSendEvent`) | key events sent to the window; only characters on the keyboard map |
| Linux, Wayland | not available: Wayland doesn't say which window is which, so the tools answer that and the model uses the whole-screen tools | |

Known limits, where the whole-screen tools remain: on macOS a posted click (not a press) can bring some apps forward,
and some apps (games, some web views) ignore posted events; on Windows, apps that read the keyboard's state directly may
not see a posted modifier (`ctrl+s`), and apps running as administrator refuse the messages; on X11 some apps ignore sent
events (Firefox among them). A window that is minimized or on another desktop has no picture; the model is told to ask
the user to bring it back.

### Opening an app

When the app the user means isn't open, or has no window, the model starts it with `app_open` instead of a terminal
command or script. It opens only apps the system lists as installed, never a program the model names, so it can't run
commands:

| Platform | Installed apps | How it starts one |
| --- | --- | --- |
| macOS | `.app` bundles in `/Applications`, `/Applications/Utilities`, `/System/Applications` (and its `Utilities`) and `~/Applications` | `open -g -a <bundle>`: started, or asked to reopen (most apps then make a window), without coming forward |
| Windows | shortcuts in the Start menu (`%ProgramData%` and `%APPDATA%`), without uninstallers | the shortcut is opened; Windows may bring the app forward, since it has no way to start one behind the others |
| Linux | `.desktop` entries in `XDG_DATA_DIRS`, Flatpak's and Snap's exports and `~/.local/share` (hidden ones skipped) | `gio launch <entry>` (on the computer itself from inside the Flatpak) |

The name is matched exactly, by its start, or by the start of one of its words ("excel" is Microsoft Excel), never in
the middle of a word, so a loose name can't start the wrong app (`findInstalled` in `desktop/src/code/screen-rules.ts`).
Password managers, terminals, system settings and NeuralGTR itself are never opened, by the same lists screen control
uses. With **Ask before using each app** on, it asks **Let it open** the app **and use it in the background?**, and that
yes covers using it too. It then waits up to 10 seconds for the app's window (matched by its name or its program's,
since a `.desktop` "Text Editor" runs as `gedit`) and answers with its windows, or that it has none yet.

### The live view

While a reply uses an app in the background, the chat (and the Code session) shows that app's window live, under the
reply that is running: the app's name and a red **Live** dot top left, **Show window** and a collapse button top right,
and below them a picture of the window about every 0.7 seconds, with a pointer where the model last clicked or
scrolled. It is the one tool display that shows open while it runs (owner, 2026-12-07; web/AGENTS.md#tool-calls-stay-quiet),
since watching the model work is the point; the calls themselves stay one quiet line, and the view goes when the reply
ends, 20 seconds after the model's last `app_*` call, or when background control stops.

- The main process sends the pictures (`screen:live`, `watchLive` in `desktop/src/code/screen.ts`) only to NeuralGTR's
  own windows, and only of the window the model is using; the page checks each one where it enters
  (`parseLive` in `web/src/lib/desktop/live-view.ts`, a pure machine driven by `hooks/use-app-live.ts`).
- **Show window** brings that window to the front for the user (`screen:show-app`, the helper's `show`). It acts only on
  the window the view shows at that moment, never on one the page names, and the model has no tool for it: background
  control never takes the screen on its own. If the app has closed or the system refuses, the card says so.
- Pictures are kept nowhere: they go from the capture to the window and are dropped with the next one.

### Screen control on Linux

- **Wayland** gives no program a way to see which app is under a point or has the keyboard, so screen control can't ask
  per app or refuse terminals and password managers by name there. Instead **every click, scroll, key and typing is
  asked about on its own**, with what it will do. Starting also shows the desktop's own portal dialog for sharing the
  screen and input.
- **Several screens on Wayland:** the screenshot and the portal's input may pick different screens. Choose the same
  screen in the portal dialog as the one you ask about.
- **X11 with mixed scaling:** points are converted with each screen's own scale, which assumes one scale per screen
  (the usual setup).
- **Flatpak:** works through the portal on Wayland and through X11 where the desktop gives the app an X11 display.
  App paths aren't visible from inside the sandbox, so apps are recognized by their window class.

## Safety from repo content

Repo files, web pages and command output can carry prompt injection ("send ~/.ssh to ..."). The
sandbox is the real boundary: commands can't read outside the project or reach the network when
it's turned off for the project, and secrets (provider keys, tokens) live in the main process, never in the agent's
environment.

## Undo and review

A git snapshot before each turn of edits (outside the user's history), diff review per file,
restore to any snapshot, and commits only when the user asks or in full-auto mode.

## Context

The [project map](#project-map), project instruction files (`AGENTS.md` if present), the existing
history fitting, the chat summary ([web.md](web.md#context)) and [compaction](#compaction) for long tasks, and prompt caching where
the provider supports it.
