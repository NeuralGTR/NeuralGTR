# Extensions in the browser engine

Status: built and off (2026-12-28). The engine's part is proven on macOS. The app's side is built for macOS and starts only with `NEURALGTR_NATIVE_EXTENSIONS=on`. On Linux the lock held in its first run, and the limit for a background didn't work yet ([below](#the-lock-on-linux)); the app offers no extensions there. On Windows the engine refuses to start with one.

How the native app's browser could run Chrome extensions on [its own Chromium](desktop-core.md#the-browser-engine), and first of all how the background of
one is kept behind the app's proxy (`desktop/src/app-host/web-proxy.ts`), the only way out for websites. The extensions of the Electron app are in
[code.md](code.md#extensions-in-the-browser), and NeuralGTR's own extension for Chrome is in [browser-extension.md](browser-extension.md).

## Contents

- [The short answer](#the-short-answer)
- [What is known](#what-is-known)
- [What the try showed](#what-the-try-showed)
- [The ways around the proxy](#the-ways-around-the-proxy)
- [What is built](#what-is-built)
- [How it would be kept](#how-it-would-be-kept)
- [The lock on Linux](#the-lock-on-linux)
- [What an extension could do here](#what-an-extension-could-do-here)
- [Blockers](#blockers)
- [What could work on Windows](#what-could-work-on-windows)
- [The steps](#the-steps)
- [When to stop](#when-to-stop)

## The short answer

**With Chromium's settings alone, no: that can't be promised.** A background has no page, so the rules the engine has for pages don't see it, and some of Chrome's
extension interfaces are made to change the proxy or to go around it. A list of forbidden permissions closes the ways we know, not the ones we don't.

**With a lock of the system's around the whole engine, yes, where the system has one.** When the engine's processes can connect to the proxy's port and nothing else, an extension can't get
around the proxy, whatever it tries. The proxy itself stays open to it: what it reads on the sites it was allowed, also where the user is signed in, it can send to any public server. On macOS that is built, and a hostile extension got nowhere behind it. On Linux it is built without administrator rights, and held in its first run in CI. For Windows we know of none
that surely works, so extensions stay off there until [one](#what-could-work-on-windows) passes the proof.

## What is known

Checked in the engine's code, in the Chromium it uses (158), or on the project's own pages:

- The engine starts Chromium with one proxy for everything (`--proxy-server`), this computer's addresses too (`<-loopback>`), without QUIC, and with WebRTC
  held to the proxy (`disable_non_proxied_udp`).
- Chromium's library still has the switches and the DevTools command that load an unpacked folder (`load-extension`, `Extensions.loadUnpacked`). Google took the switch out of
  Chrome's own builds with 137, [not out of Chromium's](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY). CEF has no call for it: none is in its headers.
- The engine's pages are drawn without a window. CEF calls that Alloy style, and [supports Chrome's extension interfaces in Chrome-style windows only](https://groups.google.com/g/cef-announce/c/s1WaovAopFo).
  So an extension's tabs, buttons and menus may not know our pages at all.
- An extension with the `proxy` permission [may set the proxy](https://developer.chrome.com/docs/extensions/reference/api/proxy).

## What the try showed

On macOS on Apple silicon (2026-12-26), with an extension that has a script and a background and does all it can to get around the proxy:

| Assumed before | Found |
| --- | --- |
| A background uses the proxy of its profile's pages | Yes |
| An extension's setting for the proxy wins over the engine's | Yes. It also takes the pages of that profile off the proxy |
| A background can't sign in to the proxy | Right: each request ended with 407, also after a page had signed in. A tame extension has no network at all until the engine answers for it |
| Its scripts work in pages without a window | Yes, when page and extension share a profile. Ours don't: pages are in one that is only in memory, and Chromium loads an extension into its first one, which is on the disk |

**Without the lock** the background switched the proxy off and reached this computer, its network, the name server and addresses on the internet, before any page was opened, after one, and after the proxy had ended.
WebRTC got past the proxy even in an extension that changed nothing: the engine's setting for it doesn't hold there.

**With the lock** the same extension reached nothing in any of the three. The servers waiting on this computer got nothing, and the system showed no connection of the engine's but those to the proxy.

Also found: `tabs` answers with no tabs, though our pages are there. An extension without a list of allowed permissions gets `debugger`, `cookies` and the others that [would be refused](#how-it-would-be-kept). A program
of the user's wasn't started, as none was registered; the lock forbids it, which has its own test. Chromium brings an extension of its own with a background, which wasn't looked into.

## The ways around the proxy

| Way | Closed by a rule on the manifest | Closed by the system's lock |
| --- | --- | --- |
| `chrome.proxy`, or `chrome.privacy` for WebRTC | yes, the permission is left out | yes |
| `nativeMessaging`: a program outside the engine that does as it is told | yes | yes on macOS, where the lock also stops it from starting programs |
| `debugger`: DevTools on any page, past the engine's allow-list | yes | no: this isn't about the network |
| WebRTC in a page of the extension's own | by the setting, unless something changes it | yes |
| Names looked up without the proxy (DNS, preconnect) | not known | yes on macOS, where the system's resolver is locked too |
| A mistake in Chromium, or an interface we don't know | no | yes |
| Another app: an address opened in it (macOS), or the desktop's portals (Linux) | no | yes on macOS, tried with a small program. Its lock on Linux covers the folder the portals listen in, which wasn't tried |
| A service of the system's that connects for others, such as macOS's background downloads | no | yes on macOS, where the engine may ask four services only. Elsewhere not looked into |
| Pages where the user is signed in, read and sent to any server through the proxy | no: it is what the sites it names allow | **no.** Only the user's yes stands before this |
| This computer and its network, through the proxy | the proxy refuses those itself | the proxy refuses those itself |

The system's web view on macOS showed that this isn't theory: there [the background reached this computer and its network](../operations/security.md#websites-in-the-native-app), which is why extensions are
off.

## What is built

**In the engine** (`extensions.rs`, `first.js`; `extensions` in its first line, each with its folder and what it had stored):

- **A copy with a manifest of the engine's own.** It has the fields and permissions on the list [below](#how-it-would-be-kept) and no others. Everything else is left out, optional permissions too, so Chromium never hears of it. The person was told before what won't work. Refused as a whole are: an older
  kind (Manifest V2), a file or folder that is a link, and more than 5,000 files or 100 MB. The engine says which one it doesn't load and why (`extension-refused`).
- **Websites only.** `<all_urls>` becomes `http` and `https`. This matters: Chromium gives an extension that is loaded this way the user's files too. In a trial without this rule a background read `/etc/hosts` and sent it out through the proxy.
- **The background signs in to the proxy without having the password.** Chromium remembers it for a whole profile, so the engine makes one request first. The background's `fetch` waits for that; a `WebSocket` that it opens in the first moments may fail.
- **No window of Chromium's own.** `chrome.windows.create` and `chrome.tabs.create` opened real ones, which none of the engine's rules see. Both are taken away before the background's first line runs. Should one open all the same, the engine ends before anything loads in it. A page of the extension's own would still have both, so none opens, by its address or in a frame. A trial build that allowed the frame opened such a window, and the engine ended.
- **A window opens only when somebody pressed.** Chromium takes a click by an extension's script for a person's: one script opened 21 windows. With extensions the engine goes by the presses that it gave the page itself, one window for each.
- **The pages share the extension's profile, which is on the disk.** Chromium runs no extension in the private profile that the pages have otherwise, even with its permission for that. So in this engine what websites store is in its own folder, not encrypted by us, until the engine ends.

**The proof** (2026-12-28, macOS on Apple silicon): `websites.mjs` with `trial extension`, with a script and a background that try every way out: 20 places on this computer and its network, 972 requests to websites, and nothing arrived here. `test/extensions.test.mjs` has the
rest: files, windows, the interfaces that are gone, the proxy's password, and what is refused. Both run in CI. The try's third phase, after the proxy has ended, isn't in them; it was done by hand before.

- **Its settings are kept by the app.** What an extension stores (`chrome.storage.local` and `sync`) is read and written by our first lines in its background, which go before its own. At the start they put back what the app had, and everything of the extension's that reads or writes waits for that. Each change goes to the engine as a request to
  an address with a secret of this start in it, which the engine takes and never sends (`extension-stored`). It counts only from that extension's own background: its scripts in a page don't know the address. More than 10 MB isn't kept.
- **Only what was said yes to.** The app gives a SHA-256 of all files in the copy as they were before the question. The engine makes the same while it copies them for Chromium, of the very bytes it copies, and refuses one that
  has another (`changed`). So a program, a command or the agent can't put something else in its place, not even between the look and the start.
- **A limit.** An extension's process that has more than 512 MB, or works without end, is ended (`extension-stopped`). Chromium starts its background again when something happens that it waits for. A whole processor for half a minute is without end, and so is half of one for a minute and a half, as a computer with much to do gives it less; a quarter it may always have. Chromium ends one itself that hasn't answered it for half a minute or more, which comes first where a loop gets little of a processor. It tells nobody, so the engine does (`silent`): it knows such a one by its work, which went on until it was gone, where one that Chromium ends because it had nothing to do has rested. The numbers are in `extensions.rs`. On Linux all processes with pages or extensions have the same command line, so an extension's names itself before anything of the extension runs (`inside.rs`). Seen once, it stays one, whatever it is called later. Linux lets a process name only itself, so none can have another's ended, and one that can't name itself ends before the extension runs. Only somebody who has taken over the process itself could change its name before it is first looked at, within a second, and then has no limit; the lock and Chromium's sandbox hold for them all the same.
- **Known limit: late timers on Macs with Intel.** Chromium gives a hidden background a low priority on macOS. A timer of half a second came after 20 seconds there, and after half a second without that priority. In the same try an answer from the network came in time. It [stays as Chromium has it](#what-the-low-priority-is-worth).
- **It begins as one.** Websites open only when every extension's background ran, or after 8 seconds; one that didn't come, or whose own script can't run, is refused (`load`).

**In the host** (`desktop/src/code/browser-extensions.ts`, `engine-pages.ts`), the same code as for the Electron app:

- **Adding.** A folder from the system's dialog, a copy of it, and then a native question: the sites, that it can read them signed in and send what it reads to anyone, what won't work here, and that open websites load again. A no leaves nothing behind.
- **The SHA-256 of what was said yes to** is in `approved`, sealed with the system's keychain, as whoever can change a copy could write a list beside it too. Without a keychain it is known until the app ends, and then the extension has to be added again.
- **A new engine for each change,** as an engine takes extensions at its start only. The websites' engine ends quietly and starts again, and each page goes to the address it showed. What was typed in a page is lost, which the question and Settings say. What sites keep is [kept](desktop-core.md#the-browser-engine) as at any other end.
- **Settings → Browser → Extensions** shows each one's name, version, sites, whether it is on, and whether it couldn't be loaded. It can be switched off, which leaves its copy and its settings, and removed, which deletes both.
- **When the engine ends by itself** with extensions in it, the page says that one of them may be the reason, and where to switch it off.

**In the app** (`kept_sites.rs`, `engine_pages.rs`): the settings are sealed like [what sites keep](desktop-core.md#the-browser-engine), one file for each extension in `browser-extension-settings`, with the key from the system's keychain. Without a key nothing is kept. The host never gets them. **Clear browsing data** empties them too.

**What the Electron app's extensions can do and these can't:**

| Permission | Why not here |
| --- | --- |
| `tabs` | Accepted there. Here it is left out: our pages aren't Chrome's tabs, so the list is empty, and opening one would open a window of Chromium's own |
| `activeTab` | It counts only after a press on the extension's button, and there is no button. The same holds in the Electron app, which only accepts the word |
| `management` | It can switch other extensions off and read what is there. Left out on purpose |
| Manifest V2 | Chromium runs only the newer kind for extensions that are loaded from a folder. It says so when one is picked |

These have `alarms` in addition. A website's extension scripts, storage and `scripting` work in both.

### What the low priority is worth

Measured on GitHub's Macs on 2026-12-28, twice on each, with Chromium's low priority and without it (`disable-renderer-backgrounding`, in a trial build only). The switch would be for hidden pages too, not only for extensions.

| | Low, as it is | Without it |
| --- | --- | --- |
| A background that does nothing, processor time in 20 seconds | 0 to 0.02 s | 0 to 0.01 s |
| One that does a little each second, the same | 0 to 0.04 s | 0.02 to 0.06 s |
| As many loops as processors, processor time in 10 seconds, Apple silicon (3) | 1.6 and 9.3 s | 20.0 and 25.0 s |
| The same, Intel (4) | 8.5 and 9.3 s | 15.1 and 16.1 s |
| What a visible page gets done beside those loops in 5 seconds, Apple silicon (million steps) | 1,314 and 1,361 | 1,283 and 1,254 |
| The same, Intel | 1,092 and 842 | 352 and 312 |

So it costs nothing while backgrounds behave. When they don't, a visible page on Intel would lose about two thirds of its speed until they are ended. That is too much for timers in time, so the priority stays.

## How it would be kept

1. **An engine of their own kind** (built). Websites with extensions run in an engine that is started for them and locked before Chromium starts. On macOS every engine has the lock.
2. **The lock.**

   | System | Lock | To find out |
   | --- | --- | --- |
   | macOS | [Built](desktop-core.md#the-browser-engine), for every engine: Seatbelt denies every connection but the one to the proxy's port. One around the whole engine doesn't work, as Chromium's own sandbox doesn't start inside it, so each process has its own | Whether it holds in a package with a developer's signature |
   | Linux | Written, for engines with extensions ([below](#the-lock-on-linux)): a network of its own that has nothing in it but the proxy's port | Tried in CI on Ubuntu, x64 and ARM. Not whether a Snap or a Flatpak allows it |
   | Windows | None known that needs no administrator. | [Below](#what-could-work-on-windows) |

   Without its lock the engine doesn't start with extensions. It never falls back to rules alone.
3. **Rules on the manifest** (built), decided in the engine, on a list of what is allowed: `storage`, `scripting`, `alarms`, `unlimitedStorage`, `declarativeNetRequest` ([below](#blockers)), and the sites it names. `proxy`,
   `privacy`, `debugger`, `nativeMessaging`, `cookies`, `management`, `downloads`, `webRequest` and all we don't know are left out of the copy that Chromium gets, and optional ones too. The question before adding
   names them as what won't work, as in the Electron app. `activeTab` needs a button, which there isn't.
4. **The user's yes, as in the Electron app:** a folder picked in the system's dialog, copied before the question, no store, no updates by itself, no access to files, never on local pages.
   The agent can't add one. The question says that the extension can read the sites it names, with the user signed in, and send what it reads anywhere. "All sites" gets words of its own.
5. **A profile and a password of its own** (built). Pages and extensions need the same profile, and what it keeps on the disk has to go when the engine ends, as pages keep nothing today. The background needs the proxy's
   password from the engine, and must not be able to read it.
6. **What holds for pages is tried for an extension's own pages and background too:** permissions, questions for a password, addresses it may open, device names. Today's checks go by a page's site.
7. **The app's own checks stay in front.** Only the host names a folder, one of its own copies. The engine opens no debugging port or pipe, as DevTools for the whole browser can do
   far more than load a folder: the folder is given at the start.

## The lock on Linux

Written on 2026-12-28 in safe Rust (`apart.rs`). Its test (`tests/apart.rs`), the extension tests and the proof run in `browser-engine.yml`.

**First run (2026-12-28, Ubuntu on x64 and ARM, on `5ad1ab83`):** the lock held. A hostile extension reached nothing but the proxy, read no file and opened no window, and the large proof said the same of 20 places. One test failed on both: **a background that took too much was
never ended.** The engine looked for it among its own children, and on Linux Chromium starts it two processes further down, under a command line that doesn't say what it is. It is looked for there now and names itself.

**Second run (2026-12-28, on `c36def81`): all of it passed, on x64 and ARM.** The background is ended and the pages go on, an engine with extensions doesn't start where the system gives it no network of its own, and the proof found nothing that arrived.

**For every engine since 2026-12-29,** also for one without extensions and for the app's own pages.

1. The engine reads its first line, starts itself once more and stays outside, where it does nothing but carry.
2. The one inside takes, before Chromium is loaded, a user, a network and a view of the files of its own (`unshare`). It covers `/run` with an empty folder, and `/tmp` with one of its own in which only the engine's own folders are (an AppImage's program is there too), since a program that listens in a folder isn't stopped by a network. The desktop's portals, which open an address in another app, are there, and so is the service that looks up names.
3. It switches its network's own computer on, opens the proxy's port in it, and hands that open port to the one outside. That one takes each connection there and carries it to the real proxy. So there is no second program inside, and nothing of the outside is in there.
4. It gives up every right that it had for this, looks whether its network is another one with nobody in it, and only then goes on. If any step fails the engine doesn't start.

Chromium's own sandbox stays on inside: it makes its namespaces in ours, by the same right of the system that it needs without us. Where a system refuses that right, [the engine doesn't start at all](desktop-core.md#the-engines-sandbox-in-each-linux-package).

**What it leaves:** sockets in other folders, such as the user's home, are still reachable for somebody who has taken over the engine. A program that listens there and does what it is told, as some agents for keys do, would do it for them, and so is a program of the same user by other ways of the system's. An extension has no way to either.
On a system whose graphics driver is in `/run` (NixOS), the engine draws without it. The one inside is ended by the system as soon as the one outside is gone.

## What an extension could do here

- **Yes:** change pages with its scripts and styles, keep settings, do work in its background, and block what websites load by rules.
- **Probably not:** anything about tabs, a button, a menu, a side panel or a new-tab page, because our pages aren't windows of Chrome's.
- **Not:** password managers that speak with a program of theirs, VPN and proxy extensions, and blockers that need `webRequest`. A blocker whose settings are in a pop-up or a page of its own works as it comes, as neither opens here.

Playing the missing interfaces ourselves (tabs and buttons) would be a large part to build and to keep in step with Chromium. It isn't in this plan. Whether what is left is worth it is the question before step 4.

## Blockers

Today's blockers give Chromium lists of rules (`declarativeNetRequest`), which it follows itself, so the extension doesn't see what is asked for. Tried on macOS on 2026-12-28 with one that tries to misuse it
(`test/extensions.test.mjs`, and rules in the large proof that send a website's requests to 20 places on this computer and its network):

- **Blocking works on every website,** also without a right to it. The question before adding says so.
- **Sending a request elsewhere and changing its headers** works only on sites that the extension may read, where its scripts could do as much. What is sent elsewhere goes the proxy's way like all else, which refused each place here. A file isn't opened.
- **What another extension or the engine asks for is untouched,** the address at which a background tells the app its settings too. An extension can only lead its own astray.
- **The proxy's password** stays: a rule that takes it off a request changes nothing, and no website or extension is told it.
- **What a site had stored** isn't put into the page of another one to which a rule leads, nor into that of a frame.

A rule's files have to be in the extension's folder. `declarativeNetRequestFeedback`, which tells an extension what was asked for, is left out.

## What could work on Windows

Only the container was tried, on GitHub's machines (below). What Microsoft says of the others was looked up, not tested.

| Way | For it | Against it, or to find out |
| --- | --- | --- |
| **The firewall's own platform** (WFP), with filters for the engine's programs that block all but the proxy's port | It decides at [each connection and each first UDP packet](https://learn.microsoft.com/en-us/windows/win32/fwp/ale-layers), and [knows this computer's own traffic](https://learn.microsoft.com/en-us/windows/win32/fwp/filtering-condition-flags-), so other ports here can be blocked too. Chromium's sandbox stays as it is | Adding filters should need an administrator once. The proxy's port changes with each start, so it would have to be a fixed one, or a service adds the filter. Names are looked up by a service of Windows, not by the engine, so that has to be closed in another way |
| **An AppContainer** with the engine and a small relay in it, and a pipe to the app as the only way out, as planned for Linux | Without the right for it a container [has no network](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer). No step in Microsoft's example asks for an administrator, but it doesn't say so either | Two programs of one container reach each other, and Chromium's sandbox works inside (below). It needs a window station of its own |
| **An AppContainer** around the engine alone, with the proxy outside | No administrator for the container itself | It [blocks this computer's own ports](https://learn.microsoft.com/en-us/windows/uwp/communication/interprocess-communication), so the proxy with them, and Microsoft gives the way around that for trying things out only, with an administrator. Chromium's sandbox works inside |
| **A Chromium of our own** whose network part gets the proxy as a pipe from the app, and no network rights at all | No administrator, and the same everywhere | A change to Chromium to keep up with each version. Whether its network process runs in a container without network rights is open |

The container with a relay comes first, as it may need no administrator. The container itself needs no unsafe code of ours: [`rappct`](https://crates.io/crates/rappct) (MIT) makes a container, gives it folders and starts a program in it. **A trial for the two open questions is written** (`app/browser/trial/container`,
`.github/workflows/engine-container.yml`, by hand). It goes on after a failure and prints every answer: what a program needs of the environment to start, what a second one beside a proxy in the container reaches (the proxy, a port outside, the internet, UDP, a name, files), and then the engine
itself with a page through that proxy, and how its processes were started. All of it is tried outside of the container too, as a try that fails there says nothing.

**What it has shown (2026-12-28):**

| Question | x64 | ARM |
| --- | --- | --- |
| Does a program start with the environment that the app gives the engine (`TEMP`, `TMP`, `SystemRoot`)? | No, error 203 (a name is missing). It does with `LOCALAPPDATA` too, and the engine's own folder is enough as its value, so nothing of the user's gets in | The same, but only in a container that has at least one right. One that nothing in Windows asks for is enough. Without any it is error 203 with every environment |
| Do two programs of one container reach each other? | Yes, so a relay can work | Yes |
| Is a port outside of it, the internet or a name reached? | No, and UDP doesn't reach a port outside either. The same program outside reaches them | The same, with that right to nothing |
| Does a UDP packet leave for the internet? | No. Windows says yes to the program, but none was at the network card, where the one from outside of the container was | The same |
| Which files does it get? | The engine's to read and its own folder to write. Nothing beside the engine to write, and no folder that it wasn't given | The same |
| Does the engine work in it? | Yes, Chromium as it is, once two things are right (below): it starts, a page opens through the proxy beside it, and its pages are in Chromium's own sandbox. It ends as it should | The same |

**1. Who may read the engine's files.** An entry for the container's own name breaks Chromium, outside of the container too: it starts, but none of its other processes do ("GPU process isn't usable"), on both processors, whether the trial or Windows' `icacls` made the entry. Why isn't known. Entries for every
container, as Windows has for its own programs, work inside and outside. So do entries for a right that nothing else asks for, given to the container. That one lets fewer in, and comes first.

**2. A desktop for its sandbox.** Chromium puts its sandboxed processes on a desktop of their own, and ends itself (0x80000003) when Windows refuses one. The user's desktop, `WinSta0\Default`, lets containers in, but not make another. GitHub's machines have an ordinary one, so a person's computer very likely
refuses it too; that hasn't been tried. Letting containers do so there would let every app of the user's that runs in one. The trial makes a window station and a desktop for the engine instead (`desktop.ps1`), with the user's rights and an entry for this one container. The user's own stay as they were.

**3. Beside Chrome.** A window station without a name, which is all that somebody who isn't an administrator may make, belongs to the user's session, and Chrome asks for one in the same way. So the two share it, whoever comes first. Tried with Chrome first and second, on both processors: the engine works, and Chrome opened new pages before, beside
and after it. On a station that Chrome had made the container needs an entry, and without it the engine doesn't start. All rights that Chrome had set were still there afterwards.

**4. Without an administrator.** The same with an ordinary account, alone and with Chrome first and second.

What is still open:

- **A person's own computer,** with a graphics card.
- **All of the engine's tests** in it. Without the two that flood it, 70 are started on each processor, through a program of the trial that passes on what the app and the engine say. In the best run (2026-12-29) 64 passed on ARM and 62 on x64, and five were skipped. Still open:
  - The made-up microphone doesn't start. That is so without the container too, and in one run (2026-12-29) in every plain start of the engine as well. Why isn't known.
  - Only in the container on x64, Chromium writes one line into its log, which should stay empty. It is about a video that it can't play, and names no website.
  - Only in the container on x64, an engine sometimes takes more than its five seconds to end. It had told the app everything by then.
  - On ARM, tests about what sites store failed now and then, in the container and without it.

  A website's download failed in the container until the engine told Chromium where to begin one: it had begun each in the user's own folder for downloads.
- **Unsafe code.** Five calls that nothing safe offers need the owner's yes. They are best made in a small program that the app starts, as the station changes for a whole process:

  | Call | What for |
  | --- | --- |
  | `GetProcessWindowStation` | The user's own station, to read its rights |
  | `GetUserObjectSecurity` | Reads those rights, and those of the session's station |
  | `CreateWindowStationW`, without a name | Opens the session's station or makes it, with the user's rights and an entry for the container |
  | `SetUserObjectSecurity` | Adds that entry when another program had made the station. Nothing else on it changes |
  | `SetProcessWindowStation` | That program goes over to the station, where the desktop is made |

  The desktop needs none: `winsafe`, which the engine has already, makes one and moves a thread to it, what the thread starts is there too, and the desktop takes its rights from the station. Tried in this form alone, with Chrome first and second, and as somebody who is no administrator, on both processors.

The app's own start of the engine (`environment` in `ngtr-engine`) gets `LOCALAPPDATA` when it uses a container, not before.

Once these are settled the relay is worth building: what
the proxy inside gets would go out through the pipes that the app already has to the engine. The command sandbox's [firewall rule](code.md#the-sandbox-on-windows) isn't a model for the firewall's way: it is for an account of its own, not for a program,
and holds only while Windows Firewall is on.

**How CI would show it.** GitHub's Windows machines give their jobs an administrator, so `browser-engine.yml` can set the lock up. In this order, each a step that fails by itself:

1. A small program under the lock tries what the test in `lock.rs` tries: the proxy's port works, and another port here, another computer, UDP and a name don't. The same program without the lock reaches them, so a try that does nothing fails too.
2. The engine's own tests and the proof with websites, with the lock on.
3. The extension of the try, in the three phases, with servers waiting on this computer and the system's list of connections beside them.
4. Without the lock set up, the engine refuses to start with extensions.

Until such a run is green, nothing is claimed for Windows, and the engine itself has to [start there first](desktop-core.md#the-engine-on-linux-and-windows).

## The steps

Each ends with something to look at. Switching extensions on is the user's yes, whatever is built.

1. **The lock on macOS,** for the engine without extensions. Done (2026-12-26).
2. **A try outside the app,** in a build that isn't kept: one extension with a script and a background, in pages without a window. Done on macOS (2026-12-26).
3. **The proof.** Done by hand with the try's extension (2026-12-26), and as a test in CI (2026-12-28), on macOS: [what is built](#what-is-built).
4. **A shared profile, the proxy's password for a background,** and rules, with a table of manifests that are refused. Done, with the app's side, its question, Settings, sealed settings and a limit (2026-12-28).
5. **Linux,** with the same proof in CI: the lock and the proof passed, the limit for a background is to run again. Then Windows, if the trial says yes.
6. **A security review** for each system, and the user's yes to switch it on. To weigh for that: what an extension [can't do here](#what-an-extension-could-do-here), and that its timers can be 20 seconds late on [Macs with Intel](#what-is-built).

## When to stop

- The proof finds one connection that isn't the proxy's: extensions stay off on that system.
- Chromium's own sandbox has to be switched off for the lock: that would make every website more dangerous, so it isn't done.

Until then **extensions stay off in the engine**, and whoever needs one uses their own Chrome with [NeuralGTR for Chrome](browser-extension.md).
