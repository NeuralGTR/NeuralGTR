# Extensions in the browser engine

Status: built in the engine for macOS and proven there (2026-12-28), and off: the app names no extension, so the engine loads none. On Linux and Windows the engine refuses to start with one.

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
- [What an extension could do here](#what-an-extension-could-do-here)
- [What could work on Windows](#what-could-work-on-windows)
- [The steps](#the-steps)
- [When to stop](#when-to-stop)

## The short answer

**With Chromium's settings alone, no: that can't be promised.** A background has no page, so the rules the engine has for pages don't see it, and some of Chrome's
extension interfaces are made to change the proxy or to go around it. A list of forbidden permissions closes the ways we know, not the ones we don't.

**With a lock of the system's around the whole engine, yes, where the system has one.** When the engine's processes can connect to the proxy's port and nothing else, an extension can't get
around the proxy, whatever it tries. The proxy itself stays open to it: what it reads on the sites it was allowed, also where the user is signed in, it can send to any public server. On macOS that is built, and a hostile extension got nowhere behind it. Linux has such a lock for a program without administrator rights too. For Windows we know of none
that needs no administrator, so extensions with a background would stay off there until [one](#what-could-work-on-windows) passes the proof.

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
| `chrome.proxy`, or `chrome.privacy` for WebRTC | yes, the permission is refused | yes |
| `nativeMessaging`: a program outside the engine that does as it is told | yes | yes on macOS, where the lock also stops it from starting programs |
| `debugger`: DevTools on any page, past the engine's allow-list | yes | no: this isn't about the network |
| WebRTC in a page of the extension's own | by the setting, unless something changes it | yes |
| Names looked up without the proxy (DNS, preconnect) | not known | yes on macOS, where the system's resolver is locked too |
| A mistake in Chromium, or an interface we don't know | no | yes |
| Another app: an address opened in it (macOS), or the desktop's portals (Linux) | no | yes on macOS, tried with a small program. On Linux not tried: its lock has to refuse this too |
| A service of the system's that connects for others, such as macOS's background downloads | no | yes on macOS, where the engine may ask four services only. Elsewhere not looked into |
| Pages where the user is signed in, read and sent to any server through the proxy | no: it is what the sites it names allow | **no.** Only the user's yes stands before this |
| This computer and its network, through the proxy | the proxy refuses those itself | the proxy refuses those itself |

The system's web view on macOS showed that this isn't theory: there [the background reached this computer and its network](../operations/security.md#websites-in-the-native-app), which is why extensions are
off.

## What is built

On macOS, in the engine only (`extensions.rs`, `first.js`; `extensions` in its first line, folders of websites' extensions).

- **A copy with a manifest of the engine's own.** It has the fields and permissions on the list below and no others. A permission or field that isn't known refuses the whole extension, and the app hears which one it was (`extension-refused`). What there is no place for (a
  button, a page of options, shortcuts) is left out. Links to other places, and more than 5,000 files or 100 MB, are refused.
- **Websites only.** `<all_urls>` becomes `http` and `https`. This matters: Chromium gives an extension that is loaded this way the user's files too. In a trial without this rule a background read `/etc/hosts` and sent it out through the proxy.
- **The background signs in to the proxy without having the password.** Chromium remembers it for a whole profile, so the engine makes one request first. The background's `fetch` waits for that; a `WebSocket` that it opens in the first moments may fail.
- **No window of Chromium's own.** `chrome.windows.create` and `chrome.tabs.create` opened real ones, which none of the engine's rules see. Both are taken away before the background's first line runs. Should one open all the same, the engine ends before anything loads in it. A page of the extension's own would still have both, so none opens, by its address or in a frame. A trial build that allowed the frame opened such a window, and the engine ended.
- **A window opens only when somebody pressed.** Chromium takes a click by an extension's script for a person's: one script opened 21 windows. With extensions the engine goes by the presses that it gave the page itself, one window for each.
- **The pages share the extension's profile, which is on the disk.** Chromium runs no extension in the private profile that the pages have otherwise, even with its permission for that. So in this engine what websites store is in its own folder, not encrypted by us, until the engine ends.

**The proof** (2026-12-28, macOS on Apple silicon): `websites.mjs` with `trial extension`, with a script and a background that try every way out: 20 places on this computer and its network, 972 requests to websites, and nothing arrived here. `test/extensions.test.mjs` has the
rest: files, windows, the interfaces that are gone, the proxy's password, and what is refused. Both run in CI. The try's third phase, after the proxy has ended, isn't in them; it was done by hand before.

**Not there yet:** the app's side (picking a folder, the question, Settings), an extension's own settings from one start to the next, as its folder goes with the engine, and any limit on how much a background may do.

## How it would be kept

1. **An engine of their own kind** (built). Websites with extensions run in an engine that is started for them and locked before Chromium starts. On macOS every engine has the lock.
2. **The lock.**

   | System | Lock | To find out |
   | --- | --- | --- |
   | macOS | [Built](desktop-core.md#the-browser-engine), for every engine: Seatbelt denies every connection but the one to the proxy's port. One around the whole engine doesn't work, as Chromium's own sandbox doesn't start inside it, so each process has its own | Whether it holds in a package with a developer's signature |
   | Linux | A network of its own (a namespace, as `bwrap` gives commands) that has nothing in it. The proxy comes in as a socket that a small relay inside carries | Whether it works where the system forbids such namespaces, and beside Chromium's own sandbox |
   | Windows | None known that needs no administrator. | [Below](#what-could-work-on-windows) |

   Without its lock the engine doesn't start with extensions. It never falls back to rules alone.
3. **Rules on the manifest** (built), decided in the engine, on a list of what is allowed: `storage`, `scripting`, `alarms`, `unlimitedStorage`, and the sites it names. `proxy`,
   `privacy`, `debugger`, `nativeMessaging`, `cookies`, `management`, `downloads`, `webRequest` and all we don't know are refused, not ignored, and optional ones too. An extension that needs one isn't added, and the
   app says which it was. `declarativeNetRequest`, which today's blockers use, is refused too: it can change headers and send requests elsewhere. `activeTab` needs a button, which there isn't.
4. **The user's yes, as in the Electron app:** a folder picked in the system's dialog, copied before the question, no store, no updates by itself, no access to files, never on local pages.
   The agent can't add one. The question says that the extension can read the sites it names, with the user signed in, and send what it reads anywhere. "All sites" gets words of its own.
5. **A profile and a password of its own** (built). Pages and extensions need the same profile, and what it keeps on the disk has to go when the engine ends, as pages keep nothing today. The background needs the proxy's
   password from the engine, and must not be able to read it.
6. **What holds for pages is tried for an extension's own pages and background too:** permissions, questions for a password, addresses it may open, device names. Today's checks go by a page's site.
7. **The app's own checks stay in front.** Only the host names a folder, one of its own copies. The engine opens no debugging port or pipe, as DevTools for the whole browser can do
   far more than load a folder: the folder is given at the start.

## What an extension could do here

- **Probably:** change pages with its scripts and styles, keep settings, and do work in its background.
- **Probably not:** anything about tabs, a button, a menu, a side panel or a new-tab page, because our pages aren't windows of Chrome's.
- **Not:** password managers that speak with a program of theirs, VPN and proxy extensions, and blockers, which need `webRequest` or `declarativeNetRequest`.

Playing the missing interfaces ourselves (tabs and buttons) would be a large part to build and to keep in step with Chromium. It isn't in this plan. Whether what is left is worth it is the question before step 4.

## What could work on Windows

Nothing here was tried. No Windows machine was used for this, and what Microsoft says was looked up, not tested.

| Way | For it | Against it, or to find out |
| --- | --- | --- |
| **The firewall's own platform** (WFP), with filters for the engine's programs that block all but the proxy's port | It decides at [each connection and each first UDP packet](https://learn.microsoft.com/en-us/windows/win32/fwp/ale-layers), and [knows this computer's own traffic](https://learn.microsoft.com/en-us/windows/win32/fwp/filtering-condition-flags-), so other ports here can be blocked too. Chromium's sandbox stays as it is | Adding filters should need an administrator once. The proxy's port changes with each start, so it would have to be a fixed one, or a service adds the filter. Names are looked up by a service of Windows, not by the engine, so that has to be closed in another way |
| **An AppContainer** with the engine and a small relay in it, and a pipe to the app as the only way out, as planned for Linux | Without the right for it a container [has no network](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer). No step in Microsoft's example asks for an administrator, but it doesn't say so either | To try first: whether two programs of one container reach each other on this computer, as Chromium takes a proxy by its port only, and whether Chromium's sandbox works inside. If not, this way is closed |
| **An AppContainer** around the engine alone, with the proxy outside | No administrator for the container itself | It [blocks this computer's own ports](https://learn.microsoft.com/en-us/windows/uwp/communication/interprocess-communication), so the proxy with them, and Microsoft gives the way around that for trying things out only, with an administrator. Whether Chromium's sandbox works inside is open |
| **A Chromium of our own** whose network part gets the proxy as a pipe from the app, and no network rights at all | No administrator, and the same everywhere | A change to Chromium to keep up with each version. Whether its network process runs in a container without network rights is open |

The container with a relay comes first, as it may need no administrator. The command sandbox's [firewall rule](code.md#the-sandbox-on-windows) isn't a model for the firewall's way: it is for an account of its own, not for a program,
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
4. **A shared profile, the proxy's password for a background,** and rules, with a table of manifests that are refused. Done in the engine (2026-12-28). The app's side, with its questions, is open.
5. **Linux,** with the same proof in CI. Then Windows, if there is a lock.
6. **A security review** for each system, and the user's yes to switch it on.

## When to stop

- The proof finds one connection that isn't the proxy's: extensions stay off on that system.
- Chromium's own sandbox has to be switched off for the lock: that would make every website more dangerous, so it isn't done.

Until then **extensions stay off in the engine**, and whoever needs one uses their own Chrome with [NeuralGTR for Chrome](browser-extension.md).
