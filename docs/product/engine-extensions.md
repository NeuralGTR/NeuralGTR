# Extensions in the browser engine

Status: a plan (2026-12-26). Nothing of it is built, and the engine loads no extension.

How the native app's browser could run Chrome extensions on [its own Chromium](desktop-core.md#the-browser-engine), and first of all how the background of
one is kept behind the app's proxy (`desktop/src/app-host/web-proxy.ts`), the only way out for websites. The extensions of the Electron app are in
[code.md](code.md#extensions-in-the-browser), and NeuralGTR's own extension for Chrome is in [browser-extension.md](browser-extension.md).

## Contents

- [The short answer](#the-short-answer)
- [What is known](#what-is-known)
- [The ways around the proxy](#the-ways-around-the-proxy)
- [How it would be kept](#how-it-would-be-kept)
- [What an extension could do here](#what-an-extension-could-do-here)
- [The steps](#the-steps)
- [When to stop](#when-to-stop)

## The short answer

**With Chromium's settings alone, no: that can't be promised.** A background has no page, so the rules the engine has for pages don't see it, and some of Chrome's
extension interfaces are made to change the proxy or to go around it. A list of forbidden permissions closes the ways we know, not the ones we don't.

**With a lock of the system's around the whole engine, yes, where the system has one.** When the engine's processes can connect to the proxy's port and nothing else, it no
longer matters what an extension tries. macOS and Linux have such a lock for a program without administrator rights. For Windows we know of none
yet, so extensions with a background would stay off there until one is found and passes the proof.

## What is known

Checked in the engine's code, in the Chromium it uses (158), or on the project's own pages:

- The engine starts Chromium with one proxy for everything (`--proxy-server`), this computer's addresses too (`<-loopback>`), without QUIC, and with WebRTC
  held to the proxy (`disable_non_proxied_udp`).
- Chromium's library still has the switches and the DevTools command that load an unpacked folder (`load-extension`, `Extensions.loadUnpacked`). Google took the switch out of
  Chrome's own builds with 137, [not out of Chromium's](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY). CEF has no call for it: none is in its headers.
- The engine's pages are drawn without a window. CEF calls that Alloy style, and [supports Chrome's extension interfaces in Chrome-style windows only](https://groups.google.com/g/cef-announce/c/s1WaovAopFo).
  So an extension's tabs, buttons and menus may not know our pages at all.
- An extension with the `proxy` permission [may set the proxy](https://developer.chrome.com/docs/extensions/reference/api/proxy).

Assumed, and to be tried in the first step:

- An extension's background uses the same network part of Chromium as the pages of its profile, and so the same proxy.
- An extension's setting for the proxy would win over the one the engine starts with.
- The proxy asks for a password, and the engine answers for a page (`Requests` in `engine.rs`). A background has none, so its first request may fail until a page
  has signed in to the proxy. That fails closed, but it isn't dependable.
- Scripts that an extension puts into pages work in pages without a window.

## The ways around the proxy

| Way | Closed by a rule on the manifest | Closed by the system's lock |
| --- | --- | --- |
| `chrome.proxy`, or `chrome.privacy` for WebRTC | yes, the permission is refused | yes |
| `nativeMessaging`: a program outside the engine that does as it is told | yes | only if the lock also stops it from starting programs |
| `debugger`: DevTools on any page, past the engine's allow-list | yes | no: this isn't about the network |
| WebRTC in a page of the extension's own | by the setting, unless something changes it | yes |
| Names looked up without the proxy (DNS, preconnect) | not known | yes, if the system's resolver is locked too |
| A mistake in Chromium, or an interface we don't know | no | yes |
| This computer and its network, through the proxy | the proxy refuses those itself | the proxy refuses those itself |

The system's web view on macOS showed that this isn't theory: there [the background reached this computer and its network](../operations/security.md#websites-in-the-native-app), which is why extensions are
off.

## How it would be kept

1. **An engine of their own kind.** Websites with extensions run in an engine that is started for them and locked before Chromium starts. An engine without extensions stays as it is.
2. **The lock.**

   | System | Lock | To find out |
   | --- | --- | --- |
   | macOS | A Seatbelt profile around the engine that denies every connection but the one to the proxy's port. The app's command sandbox already uses Seatbelt | Whether Chromium's own sandbox for its helpers still starts inside it, and whether the system's name lookups can be denied |
   | Linux | A network of its own (a namespace, as `bwrap` gives commands) that has nothing in it. The proxy comes in as a socket that a small relay inside carries | Whether it works where the system forbids such namespaces, and beside Chromium's own sandbox |
   | Windows | None known that needs no administrator. An AppContainer blocks this computer's own ports too, so the proxy with them; a firewall rule needs one yes from an administrator, as the command sandbox does | Whether either works with Chromium's sandbox |

   Without its lock the engine doesn't start with extensions. It never falls back to rules alone.
3. **Rules on the manifest,** decided in the engine, on a list of what is allowed: `storage`, `scripting`, `activeTab`, `alarms`, `unlimitedStorage`, and the sites it names. `proxy`,
   `privacy`, `debugger`, `nativeMessaging`, `cookies`, `management`, `downloads`, `webRequest` and all we don't know are refused, not ignored, and optional ones too. An extension that needs one isn't added, and the
   app says which it was.
4. **The user's yes, as in the Electron app:** a folder picked in the system's dialog, copied before the question, no store, no updates by itself, no access to files, never on local pages.
   The agent can't add one.
5. **The app's own checks stay in front.** Only the host names a folder, one of its own copies. The engine opens no debugging port: a folder is given at the start, or
   over a pipe that no other program has.

## What an extension could do here

- **Probably:** change pages with its scripts and styles, keep settings, and do work in its background.
- **Probably not:** anything about tabs, a button, a menu, a side panel or a new-tab page, because our pages aren't windows of Chrome's.
- **Not:** password managers that speak with a program of theirs, VPN and proxy extensions, and blockers that need `webRequest`.

Playing the missing interfaces ourselves (tabs and buttons) would be a large part to build and to keep in step with Chromium. It isn't in this plan. The first step shows whether what is left is worth it.

## The steps

Each ends with something to look at, and the next begins only after a yes.

1. **A try outside the app,** in a build that isn't kept: one extension with a script and a background, in pages without a window. It answers the assumptions above. About the size of a test, no feature.
2. **The lock on macOS,** for the engine without extensions. It is useful by itself: the roadmap already wants a sandbox for the engine's main process.
3. **The proof.** `websites.mjs` has a mode with an extension (`trial extension`) already. The engine's proof gets the same: a background, a page of the extension's own and a script in a page
   try every address, over HTTP, WebSocket, WebRTC and names, before any page was opened, after one, and after the proxy ended. Nothing may arrive anywhere but at the proxy.
4. **Rules and questions,** with a table of manifests that are refused.
5. **Linux,** with the same proof in CI. Then Windows, if there is a lock.
6. **A security review** for each system, and the user's yes to switch it on.

## When to stop

- The try shows that scripts and backgrounds don't run in pages without a window: then there is nothing to keep, and the settings go on saying that this browser has no extensions.
- The proof finds one connection that isn't the proxy's: extensions stay off on that system.
- Chromium's own sandbox has to be switched off for the lock: that would make every website more dangerous, so it isn't done.

Until then **extensions stay off in the engine**, and whoever needs one uses their own Chrome with [NeuralGTR for Chrome](browser-extension.md).
