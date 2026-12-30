# Native app parity checklist

Every feature of the [Electron app](desktop.md) and whether the [native app](desktop-core.md) has it. The native app replaces the Electron one only
when nothing here is missing on macOS, Windows and Linux. Taken from the code on 2026-12-24 and gone through again on 2026-12-26 and 2026-12-27: the
calls and events a window may use (`desktop/src/bridge-calls.ts`), the components of the chats and Code, the words each of them shows, looked for in
`app/crates/`, and the menus, keys, right clicks, file pickers and system hooks of `desktop/src`, and what a page gets from Chromium without a word in
the code. A test keeps the list of the words the native app doesn't show, each with its reason (`desktop/src/app-host/unused-texts.ts`).

A change that closes or opens a gap changes its row in the same change.

## Contents

- [How each was checked](#how-each-was-checked)
- [Chats](#chats)
- [Code](#code)
- [Differences that stay](#differences-that-stay)
- [Settings](#settings)
- [The app itself](#the-app-itself)
- [What nobody has tried](#what-nobody-has-tried)

## How each was checked

| Mark | Means | Where |
| --- | --- | --- |
| **T** | The window's own tests press it, without a screen and with a made-up host | CI on macOS, Windows and Linux |
| **H** | A test runs it through the real host's code | CI on Linux |
| **P** | A picture of the window with sample sessions was looked at | macOS |
| **I** | Tried in an installed or packaged app | CI, on the systems named |
| **W** | The whole app was used as a person would, without a screen: its window, its real host, web server and agent, and a made-up provider that also breaks off, hangs, sends nonsense and hits limits ([how](desktop-core.md#the-whole-app-without-a-screen)) | macOS (Apple silicon), 2026-12-26 |

Where **W** covers only a part, the row says which. `tests/whole/whole.test.mjs` repeats the main steps (a first start with a provider, a chat
that breaks off, an edit that waits for the yes, a killed host, a restart, quitting) in CI: on 2026-12-27 it passed on macOS and Linux. On Windows it failed at the killed host, which took longer there
than the test allows; it passed there on 2026-12-26.

No row was checked with a real provider's model, and none on a real screen by a person.

## Chats

| Feature | Native | Checked |
| --- | --- | --- |
| Sidebar: search, pinned, projects, days, rename, move, delete, dragging | Yes; a chat is also renamed by a double click | T, W: all but dragging |
| Messages: streaming, thinking, tool runs, sources, stop, regenerate, continue, edit, versions, quotes, folding | Yes | T, H, W: not sources and folding |
| The line while a reply hasn't started: what it waits for, trying again. The dots fade without rising | Yes | T, H, P, W |
| Message field: files, pictures, folders, videos, paste, drop, queue, skills, knowledge, private chat | Yes, also an MP4 written while it was recorded. A WebM that doesn't say how long it is can't be attached, in the Electron app neither | T, H, W: files, queue, private chat |
| Context meter, cost, spending limit, the note after a change of model | Yes | T, W: the meter |
| Model menu: search, where each runs, what it is good at, presets | Yes | T, P, W: choosing a model |
| Model menu: an id that isn't listed, a local model on offer to download or start, how open a model is (its tags) | Yes | T, P |
| The button that shows which local models run, with **Stop** | Yes | T, P |
| Charts, tables, choices, quizzes, flashcards, callouts, formulas | Yes | T, P, W |
| Mermaid diagrams, also opened large, HTML previews, running a canvas's page | Yes; [on Wayland without XWayland](#wayland-without-xwayland) in the browser engine | T; diagrams P |
| Pages of MCP apps | Yes; [on Wayland without XWayland](#wayland-without-xwayland) in the browser engine | T |
| Forms from MCP servers | Yes | T, H |
| Made pictures | Yes | T |
| Made videos | Yes, in the system's web view; [on Wayland without XWayland](#wayland-without-xwayland) an MP4 is named only | T |
| Canvas | Yes | T, W |
| Python in chats | Yes; [on Wayland without XWayland](#wayland-without-xwayland) in the browser engine | T |
| Dictation | Yes, with a local model, which it offers to get when there is none, or a Whisper server; not tried with a real microphone | T |
| Read aloud, and the natural voice (Kokoro) | Yes, with a model that speaks, which Settings → Voice offers to get, or the computer's own voice | T |
| Voice mode | Yes, talking over the reply too; not tried with a real microphone | T |
| Realtime voice | Yes, over a WebSocket, with a key kept on this computer; not tried with OpenAI itself | T |
| Projects: page, files, instructions, memories, sharing | Yes | T, W: made, and a chat in it |
| Scheduled chats, shared chats, links, reports | Yes | T; W only as far as the question to sign in |
| Continue in Code | Yes | T, W |
| Welcome, one-click local setup, tips, announcement | Yes | T, W: welcome and tips |
| Donate | Yes | T, P |
| Looks like the web app: chats, dialogs and settings side by side, computer and phone width, light and dark | Yes; [what still differs](#how-close-chats-and-settings-look) | P |

## Code

| Feature | Native | Checked |
| --- | --- | --- |
| Projects, sessions, tabs, search, archive, export, import, read-only link | Yes | T, P, W; the link only as far as the question to sign in |
| The line while a reply hasn't started, as in chats: starting the GPU, loading or reading on this computer, trying again | Yes | T, H, W: trying again, with no network |
| Transcript, approvals, plans, questions, secrets, rewind and redo, goal, compaction | Yes | T, P, W |
| Message field: `/`, `@`, files, modes, thinking, steering, queue | Yes | T, W |
| Choosing the custom agent a session runs as | Yes | T, H, W: the menu lists the project's own |
| The line that says a usage limit is near | Yes | T |
| Subagents: the tree, stopping one | Yes | T, W: one ran |
| Worktrees: make, merge, remove | Yes | T, W: also a merge refused for uncommitted work and for a conflict |
| Automations | Yes | T, W: also a schedule that came due by itself |
| Inspector: Overview, Files, Changes, Terminal, Skills | Yes | T, P, W |
| Inspector: Browser | Yes: the user's own servers, the project's pages and websites (2026-12-29); [what is different](#websites) | T, H, P |
| The agent's tools for the built-in browser | Yes: on the user's own servers and the project's pages, and on websites where those open (2026-12-29). Without the browser engine five tools that need developer tools aren't offered ([which](desktop-core.md#the-built-in-browser)) | T |
| File previews: text, Markdown, pictures, PDF, Word, Excel, PowerPoint | Yes | T, H, P, W: not PowerPoint; a damaged Word file too |
| Comments on lines, side questions | Yes | T, P, W |
| Several folders in a project: picked or dropped one at a time, put in order | Yes | T, H, W: a folder picked and added |
| Folders over SSH and in WSL | Yes | T, P |
| Sessions on a cloud computer (behind a flag) | Yes | T, H: with a made-up account and the real worker; not tried on a provider's computer |
| Plugins: installing, buttons, sections | Yes | T, W: one of the project's own, with a button, a section and a command |
| Plugins: their own pages | Yes; [on Wayland without XWayland](#wayland-without-xwayland) in the browser engine | T |
| Plugins: themes | Yes | T, W: one from a plugin of your own is offered |
| Screen control: glow, cursor, bar, Esc | Yes | T |
| Screen control: the setup of macOS's permissions | Yes | T |
| Screen control and background apps: the live view | Yes | T |
| Computer access and its questions | Yes | T, W: the terminal |
| Opening in an editor | Yes | T, H: a stand-in editor is started on Linux and Windows; no real one was |
| Notifications when Code waits or is done; pressing one opens its session | Yes, without a sound when **Sound when Code needs you** is off; the sound itself was never heard | T, W: that one is sent |

### Websites

They open in the app's own Chromium only ([the engine](desktop-core.md#the-browser-engine)). Read in the code and in its tests on 2026-12-27.

| What the Electron app does | Native | Where |
| --- | --- | --- |
| Opens websites | The Flatpak [sets the engine up first](desktop-core.md#the-engines-sandbox-in-each-linux-package), with the user's password, as the AppImage and the `.tar.xz` do on Ubuntu. Passed in CI on 2026-12-28 for the Flatpak | Linux |
| Plays MP4 videos | Yes, with our own build of Chromium 160, which passed its trials (2026-12-30). Not yet on Macs with Intel, which have CEF's build until ours is ready | Macs with Intel |
| Keeps all that a site stores | Its cookies, `localStorage` and IndexedDB, sealed with the system's keychain; without one nothing, and the app says so once. Caches and workers are gone after a restart | All |
| Opens a site whose certificate the user or their company added to the system | On macOS and Windows. On Linux not: such a site is refused, as the engine sees only Chromium's own list ([why](desktop-core.md#the-engine-on-linux-and-windows)). Read in the code, not tried | Linux |
| Plays a website's sound | Yes. On Linux the engine hands it to the app, which plays it ([why](desktop-core.md#the-engine-on-linux-and-windows)); on macOS and Windows Chromium does. CI hears it on Linux, and on macOS the system said that the engine was playing while a page did, and not once it was muted (2026-12-29); no person has listened yet | - |
| Asks whether a site may have the microphone | Yes, for each site, and macOS asks once for the app. No website has listened with a real microphone yet, and it wasn't tried in a signed package | macOS |
| Asks whether a site may read the clipboard | Yes, for each site. Tested on macOS only; not tried on a real Linux desktop or in a package | Linux |
| Asks whether a site may know the place or show notifications | Yes, for each site, and only a clear yes counts. The place comes from the system, to about a kilometre. A notification begins with the site's name and comes only from an open page; pressing it shows its tab. Tested on macOS only; no real place or notification yet, and not tried in a package | All |
| Shows a site's video in a small window over the others, and lets a site pick a file, a folder or a color, share, pay, or use devices, by a window of Chromium's own | No: such a window would ask and answer without our rules. A site finds these missing and goes its other way | All |
| Runs unpacked extensions | No | All |

### How close Code looks

Measured on 2026-12-25 on macOS: the place, size, weight, line height and color of every text, and the edges and corners of every box, next
to the web app's computed values. That covers ten sample sessions with the Inspector's **Overview** at 1280 x 1000 in light and dark, the
Inspector's other tabs but the browser, the menus of a project, a tab, `/` and `@`, **Automations** and its form, **Open on another computer**,
**Open folders**, the notice before a cloud session, **Rewind** and **Redo**, a goal, subagents, a worktree's menu, permission rules, the bar over
selected lines, a question with its choices, a key the agent asks for, a side question, sharing a session, the models that run, the browser's empty
page and one that can't be opened, screen control's setup, the Paper and Ember themes, windows 375 and 390 pixels wide, and a made-up session on
another computer: choosing it, agreeing to what is installed, the folders there and a lost connection. Colors are the same, and texts and boxes are at
most 3 pixels apart. Not measured: a website in the browser. What still differs:

| Difference | Why |
| --- | --- |
| The columns of a table are shared out up to 15 pixels differently | A browser's own rule for the widths of a table |
| The words of a small link in Settings keep their color under the pointer; the line under them changes | Everglass changes the color of a whole text, not of a part of it |
| Buttons are taller where the screen is touched | A finger needs the room |
| A card that asks for approval is always open, and has no arrow to fold it | What is asked about is never hidden |
| Menus open 2 pixels further from their button | Everglass has one distance for all of them |
| In a narrow window **Rewind** and a worktree's menu open at their button, not across the window | They are next to what they are about |
| The box for a key has words of 14 pixels in a narrow window too, not 16 | The web app's are larger there so that a phone's browser doesn't zoom in |
| Sessions on another computer have tabs, and their folder no **Show in Finder** | [As decided](desktop-core.md#another-computer); the folder isn't on this computer |
| In a narrow window **Rewind** shows when the pointer or the keyboard is near, as in a wide one | A window this narrow still has a mouse |

### How close chats and settings look

Measured on 2026-12-25 on macOS: the place, size, weight, line height and color of every text, next to the web app's computed values with the
same sample data, at 1280 x 1000 in light, dark and the Ember theme and at 375 x 812 in light. That covers the first start and signing in, the start
screen, a chat with every kind of answer, a private chat, the canvas, voice mode, the model, **+** and chat menus, the dialogs for searching chats, projects, moving
and deleting, **Continue in Code** and scheduled chats, a project's page with its five tabs and its settings, the account's menu and pages, and sharing
a chat or a project, a chat shared by someone else and reporting one. The settings pages were measured from top to bottom, in windows 4,096 pixels
high. Voice mode was measured while it starts, listens, hears, writes down, thinks and speaks, with made-up sound. Not measured: the browser's page, which
was hidden then. Colors are the same, and texts are at most 3 pixels apart, except as listed here. The sidebar's color was read from the web
app's pixels, since the desktop app lays a color that lets 38% through on the window's background, twice; ours is that mix, at most 1 of 255 off.

At phone width a second page of Settings can look chosen, such as **Connectors** after a press on **Responses**: the row moves the chosen one to the
middle, and the next comes to lie under the pointer. The web app does the same with a mouse.

| Difference | Why |
| --- | --- |
| Buttons are taller where the screen is touched | A finger needs the room |
| Some words in code have another color. On files of this repository TSX, YAML, TOML and JSON had the same, Rust, Python, TypeScript, CSS and shell 97% of it or more (2026-12-28) | The two color code with different libraries |
| In a narrow window the sidebar over a chat is solid and a little lighter | The web app's lets the dimmed chat show through, so words lie on words, and in light mode the open chat's own grey is hardly to be seen on it |
| Voice mode's circle stays behind the words when it is at its largest | The web app's covers part of them |
| The arrow in "Settings → Code" is shorter | Ours is Geist's; the web app's font files leave it out, so a browser takes another font's |
| Lists to choose from have our own arrow | A browser draws the system's |
| Checkboxes and choices in **Continue in Code** have the theme's color, not the browser's blue | The web app leaves them to the browser there |
| A slider's line is thinner and its knob has a ring | Everglass's own slider; it takes the same room |
| On a phone the canvas leaves out the word "document", and its title is whole | The web app cuts the title |
| A project's description and the choice of its icon are taller, the latter with 6 in a line on a phone, not 8 | A finger needs the room |
| Each chat in a project's list sits half a pixel lower than the one before it does in the web app | Everglass gives a line of text whole pixels: 23, where the browser has 22.5 |
| What isn't set yet on a project's page has the usual grey, not a paler one | The web app's is hard to read: 3.3 to 1, and 4.5 is what text needs |
| Voice mode says at the bottom where the recording goes | Only the native app says it there |

### What works a little differently

| Difference | Why |
| --- | --- |
| The calendar and the clock beside a date or a time are our own. The clock has every fifth minute; the others are typed | A browser draws the system's or its own |
| Words in a diagram that HTML gives a size are as large as the others; colors, bold, italic and lines are drawn | A diagram comes back as a picture, which can hold no HTML, and its boxes are measured before the looks are drawn |
| A link in a preview is asked about before the browser opens it, and pictures and data from `http` addresses don't load there | The page is a stranger's, and the system's web view can't tell a press from a script |
| On a Wayland screen with a scale such as 125% many desktops draw the whole app a little blurred | It runs through XWayland there, as the system's web view needs X11 |
| AVIF pictures show no preview on Wayland without XWayland where no engine may start | The page that draws diagrams reads them |

### Wayland without XWayland

The system's web view needs X11. On a Wayland desktop that has none, the app's own pages are shown by [its browser engine](desktop-core.md#the-apps-own-pages), where one may start: in the `.deb`, `.rpm`, Arch's package and the Snap, and in an
AppImage or archive outside of Ubuntu. Elsewhere, so in every Flatpak on Wayland, a diagram shows its source, a preview, a server's app and a plugin's page a note, and Python isn't offered. Not tried on a real desktop.

### The window itself

| Difference | Why |
| --- | --- |
| On Windows and Linux the panel of a session, a chat's head and the open sidebar have a line above them for the window's buttons where the window is narrow; on a Mac the panel has one where it reaches under them | The web app keeps room beside them, which leaves the model's name none |

## Differences that stay

Accepted on 2026-12-29, with the reason beside each in the tables above. They are no gaps, so the switch from the Electron app doesn't wait for them.

- **The native app is easier to read or to press:** taller buttons, descriptions and icons where the screen is touched, the usual grey for what isn't set, a solid sidebar over a chat, the whole title of a canvas, voice mode's words over its
  circle and where its recording goes, a card that asks for approval always open, **Rewind** and a worktree's menu at their button.
- **A browser's own looks aren't copied:** the color of checkboxes, the arrow of a list and of "Settings → Code", a slider's line and knob, how a table shares out its columns, 14 pixel words in the box for a key.
- **What the interface framework does the same way everywhere:** menus 2 pixels further from their button, and whole pixels for a line of text, which keep letters sharp.

## Settings

| Feature | Native | Checked |
| --- | --- | --- |
| General, Appearance, Responses, Tools, Memory, Knowledge, Shortcuts, Data, About | Yes | T, W: every page and tab opened, in light, dark and at phone width; the language changed to German and Japanese and kept for the next start |
| Models: local models, own models, import, local API, Local Anywhere, providers, ChatGPT plan, sharing, presets, setup file | Yes | T, W: a provider added, tried and saved; the other pages opened |
| Trying a model that speaks or transcribes | Yes; recordings as WAV, MP3 or FLAC, and not tried with a real model or microphone | T |
| Connectors, skills, catalogs, Code, hooks, MCP servers, the browser extension, phones | Yes | T, W: a project's hook and MCP server, asked about and used; the pages opened |
| Account: profile, password, passkeys, two-step, devices, usage, export, delete | Yes; a passkey, Google and signing up happen in the browser | T |
| Finding the user's place | Yes; not tried on a real screen | T |
| Remembered approvals: seeing and removing them | Yes | T, H |
| Screen control's switches | Yes | T |
| The built-in browser's settings | Yes, where websites open; extensions stay off ([why](desktop-core.md#the-built-in-browser)) | T, H |
| Managed by your organization: what the policy fixes, and why it can't be read | Yes | T, H |
| The usage statistics switch | Yes; counted from the first release that is built for it | T |
| The Admin label and its link | Yes | T |

## The app itself

| Feature | Native | Checked |
| --- | --- | --- |
| Menus with the user's own keys | Yes; the voice behind **Speech** was never heard | T |
| Making everything larger or smaller: **View → Zoom In**, **Zoom Out**, **Actual Size** (⌘+, ⌘-, ⌘0) | Yes, in all windows and kept for the next start; not tried on a real screen | T |
| Right click on text: cut, copy, paste, select all, what a word may have meant | Yes, with **Learn Spelling**, and **Look Up** on macOS; neither was tried with the system's own dictionary | T |
| Right click on a link: open it, copy its address | Yes | T |
| Spelling: marks and suggestions while typing | In every field for prose, in chats and Code. On Linux only with `hunspell` or `aspell` on the computer, which the `.deb` and `.rpm` recommend; Settings names what to install where there is neither | T |
| Tray, running on without a window, the number on the Dock's icon | Yes | T |
| **Help → Troubleshooting**: the logs, a bug report, profiles | Yes | T, H |
| Chats or sessions that can't be saved, as on a full disk: said once, and tried again until it works | Yes | T, H: a file that refuses to be written |
| Several windows, and their places at the next start | Yes | T, W: a session moved to a window of its own, used there and closed |
| Links that open the app | Yes; for the AppImage and the `.tar.xz` after a press in **Settings → General → Show in the apps menu**, tried on Xfce without a screen, both passed (2026-12-29) | T; opened by the system on CI's macOS, Windows and Linux (`.deb`) |
| Starting at login (the Electron app has none) | Yes | T |
| One running copy, the lock on its data | Yes | T |
| Updates | Yes, but no feed is set. A copy from a store or a Linux repository says that its system brings the new version | I: macOS, Windows, Linux (AppImage) |
| The offer to move to **Applications**, when a Mac app is opened from Downloads or its disk image | Yes ([how](desktop-core.md#moving-to-applications)) | T: the question and the move; not tried with a signed app from a real disk image |
| Bringing over what the Electron app has, its downloaded models too, which take no space twice | Yes; with models not yet tried in packages | T |
| What's new after an update | Yes, but no feed is set | T |
| Packages: `.dmg`, installer, `.deb`, `.rpm`, AppImage, archive, Flatpak, Snap, AUR | Yes; a release has the Flatpak and the Snap for x64 and ARM, and Arch's recipe as a `.tar.gz`, but there was none yet | I: each started, reached its host and showed a page on 2026-12-25. With the browser engine in it, only Windows' have started so far |
| The Windows installer's signature | Not yet, as for the [Electron app's](desktop.md#signing-on-windows): SmartScreen warns before an unsigned one runs | - |
| Linux repositories | Made with a release only; none is published | T |
| Homebrew and winget | They get the native app with the first release that has it | Nothing sent yet |
| Stores | **No** | Nothing to try yet |
| The Electron app's data | Everything but sign-ins and keys, when the user asks for it in both apps; on a Mac through a file that waits | H; I on Windows and Linux; on a Mac on 2026-12-25, before it went through a file |
| Proxies, corporate certificates, PAC files | Yes | T; I on Windows |
| Keeping the computer awake, one lock however many ask | Yes | T |

## What nobody has tried

- **A real screen.** Several windows, screen control, the tray, notifications and dialogs have only been tested in parts.
- **A screen reader,** on any system.
- **A real sign-in,** a real provider, and a long session in the installed app. Without a screen and with the made-up provider, 14 minutes with 410 turns
  in about 100 sessions went through, with the host killed once: the window stayed under 60 MB and the host under 215 MB. Six more minutes
  with replies of up to 1,500 words, 163 turns, went through too: the window stayed under 70 MB, the host and the web server under 240 MB each.
- **A real microphone** and sound: dictation, voice mode and reading aloud.
- **Opening in a real editor,** folders over SSH and in WSL on another computer, and sessions on a provider's cloud computer.
- **Starting at login** by signing in to a computer.
- **Wayland:** the app runs through XWayland there, which nobody has tried on a real desktop. Without XWayland its own pages are the browser engine's, and an app
  that was closed while a turn ran stays open, made small, after the turn. Files dropped there were tried in a window of Everglass only, not in the app.
- **An Intel Mac:** in CI the package started on such a Mac and its browser engine passed all its tests (2026-12-29). Nobody has used the app on one.
