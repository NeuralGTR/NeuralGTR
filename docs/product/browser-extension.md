# Browser extension

Status: built (2026-11-26), loaded unpacked for now; not yet in the Chrome Web Store.

**NeuralGTR for Chrome** (`extension/`) lets chats, NeuralGTR Code and `ngtr` use your own browser: open pages, read
them, click, type and fill forms, as you, signed in where you are. It also has a chat of its own in Chrome's side
panel, next to the page you're on. It works with any model that can call tools. This page covers installing it,
signing in, the side-panel chat, connecting it, what it asks and refuses, the tools, and how it works inside.

## Contents

- [Installing it](#installing-it)
- [Using it](#using-it)
- [Finding your NeuralGTR](#finding-your-neuralgtr)
- [Signing in](#signing-in)
- [Checking the connection](#checking-the-connection)
- [The side-panel chat](#the-side-panel-chat)
- [Settings](#settings)
- [Connecting a NeuralGTR page](#connecting-a-neuralgtr-page)
- [Connecting the desktop app and ngtr](#connecting-the-desktop-app-and-ngtr)
- [What it asks and refuses](#what-it-asks-and-refuses)
- [The tools](#the-tools)
- [How it works](#how-it-works)
- [Privacy](#privacy)

## Installing it

Until it is in the Chrome Web Store, build it and load it unpacked (Chrome or Edge 125 or later):

```bash
cd extension && npm install && npm run build
```

Then open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick `extension/dist`.
`npm run build -- --zip` also writes `extension/dist.zip`, the file a store upload takes.

The NeuralGTR service it signs in to is fixed at build time by `NEURALGTR_EXTENSION_SERVER` (an origin such as
`https://neuralgtr.example`; unset, `http://localhost:3000`), and can be changed later in the side panel's menu
(**Change server…**), or by picking a NeuralGTR tab the panel found ([Finding your NeuralGTR](#finding-your-neuralgtr)):

```bash
cd extension && NEURALGTR_EXTENSION_SERVER=https://neuralgtr.example npm run build
```

## Using it

Once it is connected, ask for something in a browser in plain words ("check my order status on example.com", "fill
in this form with…"): the `user_browser_*` tools are offered whenever the extension is connected, and the model
picks them like any other tool. `/browser <task>` (a built-in skill in chats and Code, and a command in `ngtr`) says
it outright.

Everything happens in tabs of a tab group named **NeuralGTR**, which the extension makes. You can put a tab of your own
in it by chatting about it in the side panel (with the tab chip on); tabs outside the group are never touched. The
toolbar badge shows **on** while something is connected, **•••** while a step runs, and **off** when paused.

### While it works

The tab NeuralGTR is working in glows with a soft blue frame, and NeuralGTR's own cursor, a blue arrow labelled
**NeuralGTR**, glides to each point before it clicks, types into a field, chooses an option or points at something,
with a ripple where it clicks; between those it waits where it last acted. The glow fades 3 seconds after the last
step. It is drawn in the page over the debugger the extension already uses (`extension/src/overlay.ts`): a closed
shadow root outside the page's body, hidden from the accessibility tree and never in the way of the mouse, so it
changes nothing the page or the model sees; it's hidden while a screenshot is taken. It is built with DOM calls, inline
styles and the Web Animations API only, never `innerHTML` or a `<style>` element, so pages with Trusted Types or a
strict style policy (YouTube, Google, GitHub) show it too; if a page still throws, the service worker logs it as
`NeuralGTR overlay:`. Your own mouse stays yours: NeuralGTR's clicks are sent to the page directly.

**Pause NeuralGTR** in the side panel's **More** menu (or the pause button on the settings page) stops everything at once: running steps end, the debugger detaches and every call is refused
until you resume. Chrome's own "is debugging this browser" bar does the same (its **Cancel** pauses the extension).

## Finding your NeuralGTR

Someone running their own NeuralGTR shouldn't have to type its address. When the panel isn't connected yet, or can't
reach its server, it looks through your open tabs for NeuralGTR pages (every page of the website and the app has
NeuralGTR in its title) and offers up to 3 of their addresses, the tab beside the panel first, each with **Use this**
(`foundServers`, `extension/src/connection.ts`). A title is only a hint: choosing one asks Chrome for access to that
address (once per server), checks that it answers `/api/auth/session` the way NeuralGTR does, and only then switches;
if the server needs an account, signing in follows straight away. **Use another address** (and **Change server…** in
the menu) still takes any address by hand.

## Signing in

The side-panel chat uses your NeuralGTR account: your models, your providers and your usage allowance. Choose
**Sign in** in the side panel:

1. Chrome asks to let the extension reach the NeuralGTR server (once per server).
2. A NeuralGTR window opens (`chrome.identity.launchWebAuthFlow`) on **Sign in to NeuralGTR for Chrome**. Sign in
   there if you aren't, and approve.
3. The service sends the window to the extension's own address (`https://<extension id>.chromiumapp.org/callback`)
   with a one-time code, and the extension trades the code and its PKCE secret (`POST /api/auth/device/token`) for a
   session. The window closes by itself.

The session is an **extension session**: the service accepts it only as an `Authorization: Bearer` header, on the
chat and model routes and to sign out, never as a cookie and never for account settings, keys, sharing or the admin
console (`web/src/lib/server/accounts/http.ts`). It shows under the account's devices as NeuralGTR for Chrome. The
token is kept in the extension's local storage; **Sign out** in the side panel's menu forgets it and ends it on the
server (`POST /api/auth/logout`). Changing the server signs out of the old one first.

A server that doesn't require accounts needs no sign-in. With accounts off, connecting is one click (**Connect to
<host>**: Chrome's access question, nothing else) and the panel chats as a guest. With accounts optional it chats as
a guest too, and **Sign in** in the **More** menu (or in the connection check) adds your account for your own models
and keys; a sign-in you close part-way, or a session that ends, leaves you a guest rather than locked out. Only a
server that requires accounts shows the sign-in screen first. A guest's chat carries no cookies, so the service lets it
in from the extension's own origin (`chrome-extension://…`) even though its cross-site check refuses other sites' pages
(`gate` in `web/src/lib/server/accounts/http.ts`).

## Checking the connection

The dot and address at the top of the side panel say at a glance whether everything works (green), is still
connecting, or needs something from you (amber). Clicking it, or **Check connection** in the **More** menu, opens a
short list in plain words, problems first, each with the one button that fixes it (`connectionChecks`,
`extension/src/connection.ts`, tested as a table):

| Row | When it needs you | Button |
| --- | --- | --- |
| Paused | NeuralGTR is paused | **Resume** |
| Server | Chrome hasn't given access yet, or the server doesn't answer | **Allow**, **Try again** |
| Account | the server requires an account and you aren't signed in (a guest elsewhere is fine, with **Sign in**) | **Sign in** |
| Model | the chosen model can't call tools, so it can't use the browser | (pick another in the model menu) |
| NeuralGTR tabs | none connected now (fine; they connect when you open one) | **Open** |
| Desktop app | not linked (fine) | **Pair** |

## The side-panel chat

Click the extension's toolbar button (or press **Ctrl+Shift+Y**, **⌘+Shift+Y** on a Mac) to open the chat in Chrome's
side panel (`extension/public/panel.html`); the button has no menu of its own. It stays open as you move between
tabs. The panel has no title of its own (Chrome already shows the extension's name above it) and no suggested prompts,
so the narrow panel is left to the chat; its text is set larger than the rest of the extension's pages for reading.

The **More** menu has your account (**Sign in** for a guest), **Continue in Code** (signed in, once the chat has a
message; [below](#continue-in-code)), **Check connection**, **Ask before every action**,
**Pause NeuralGTR**, **Settings**, **Change server…** and **Sign out**. **Settings** opens the extension's settings page in a tab
([Settings](#settings)).

- **Ask about this page or act on it.** The tab you're on is shown as a chip under the text box; with it on, your
  message says which tab you're looking at, and the model can read it or work in it with the same `user_browser_*`
  tools as chats, without a question unless you turned one on
  ([What it asks and refuses](#what-it-asks-and-refuses)). Click the chip to leave the tab out. A tab NeuralGTR
  can't use (NeuralGTR's own app, a `chrome://` page, a blocked site) shows a lock on its chip and the reason under the
  text box before you send, and the model is told the reason too, so it explains instead of saying it has no tab.
- **Any of your models.** The model menu lists the models your account offers (`/api/models`), with the same choice of
  default as the web app. A model that can't call tools still chats, without the browser tools.
- **Your own computer's models.** With [Local Anywhere](local-anywhere.md) on in the desktop app on your computer, paste
  the link under its code in the extension's **Settings → Your computers**: that computer's models join the model menu,
  and their chats go to it end-to-end encrypted over the relay, with the browser tools. The relay is the server the
  extension is set to, or the link's own site, which Chrome asks you to let the extension reach when you paste it.
  The computers are listed there with a **Remove** button (`extension/src/computers.ts`).
- **Images.** Attach up to 4 images to a message with the image button, by pasting or by dropping them on the text
  box; they're scaled to 1024 px on the longest side, as in the web app. While a chat has images the model menu lists
  only models that read images (and switches to one), and says so if none of yours do. A model that reads images
  also sees the screenshots it takes (`user_browser_screenshot`), sent after the round's tool results as in web chats.
- **Says what it's waiting for.** Before a reply starts, the working line says what the main app says
  (`web/src/lib/chat/wait-status.ts`): **Connecting to the model…**, then **Starting the GPU…** and **Loading the
  model…** when our GPU is waking from a quiet spell, or **Waiting for <provider>…** for your own provider's model, or **Your computer is getting to work…** for a model
  running on your computer. Its system prompt carries the date but not the time, so a local model's prompt cache
  stays warm between messages.
- **Each step is shown** as it runs (open, read, click, type), with a screenshot's thumbnail when a step took one, and
  **Stop** ends the reply and any running step. **Ask before every action** in the menu asks before each one.
- **Chats stay in the extension.** The last 30 are kept in the extension's local storage (without images or
  screenshots: the model is told an image was there) under **History**; they never go to your account's chat history.

### Continue in Code

Signed in, **More → Continue in Code** moves the chat's task into [NeuralGTR Code](code.md#ngtr) in your terminal, as
in a browser chat ([web.md](web.md#continue-in-code)): check the goal and whether the chat's latest messages (and
their images) go along, then **Get the command** gives `ngtr --from-chat <code>` to run in your project's folder, with
`ngtr` signed in to the same account. The code works once, for 10 minutes. The dialog is driven by the web app's own
machine (`web/src/lib/agent/terminal-handoff-machine.ts`); the hand-off goes to `POST /api/handoffs` with the
extension's bearer session.

The side panel's logic is a state machine (`extension/src/panel-machine.ts`, tested without a browser); the page
(`extension/src/pages/panel.ts`) only runs its effects: the reply stream (`POST /api/chat`, the web app's own reader),
and tool calls, which go to the service worker over a `neuralgtr-panel` port like any other connection.

## Settings

**More → Settings** in the side panel opens the settings page (`extension/public/settings.html`,
`extension/src/pages/settings.ts`). A change is saved at once, and the open side panel follows it without losing the chat.

| Section | What it holds |
| --- | --- |
| Account | Who is signed in, **Sign in** and **Sign out**, and the address of your NeuralGTR (checked to answer as NeuralGTR before it is saved) |
| Using your browser now | The chats, apps and `ngtr` connected now, and the tabs in the NeuralGTR group |
| General | **Language**, **Theme** (system, light or dark), and the shortcut that opens the side panel (**Change** opens Chrome's own page for it) |
| Side-panel chat | **Default model** (also changed by picking a model in the panel), the key that sends a message, whether the panel opens with the current tab shared, your own **Instructions**, **Temperature** and **Max reply length**, with the app's defaults |
| Sites | Sites always allowed, the two questions, and **Never use** ([What it asks and refuses](#what-it-asks-and-refuses)) |
| Connected | NeuralGTR pages, the desktop app and `ngtr`; pairing with a code, and whether a desktop app on the same account [links by itself](#through-your-account) |
| Your computers | Computers reached through [Local Anywhere](local-anywhere.md) |
| Your data | **Export chats** (a file the app's **Settings → Your data → Import chats** reads, without the browser steps), **Delete all chats**, and **Reset settings** (language, theme and the side-panel chat's options) |

**Language** starts on **Automatic**, the browser's languages. A choice applies to the side panel, the settings page, the
approval window and the toolbar button's tooltip. Chrome's own extensions page always shows the description in Chrome's
language, and the lines for each browser step ("Read the page") are in English, as in the app.

The preferences are the extension's own (`extension/src/preferences.ts`): its session can't read the account's settings,
so they don't sync with the app. Settings for things the side panel doesn't have (web search, voice, memory, skills,
provider keys) stay in the app.

## Connecting a NeuralGTR page

Chats on the NeuralGTR you signed the extension in to can use your browser with nothing more to do: signing in gives
the extension access to that server (Chrome asks once), and from then on it adds a small bridge to that origin's
pages (`extension/src/bridge.ts`), tabs already open there included, so they connect without a reload. The page talks
to it with window messages (`web/src/lib/browser/client.ts`). Only the signed-in server gets the bridge, and only in
its top frame; signing out of it or changing the server takes the bridge away again. Pages connected by an earlier
version of the extension stay connected and are listed under **Connected** on the settings page, with
**Disconnect**.

While the extension isn't connected to the page, a chat's prompt says so, so a model asked to use the browser tells
you what to do instead of saying it can't or writing code for it, and gives the site as a link you can open now
(`browserNotConnectedPrompt`, `web/src/lib/browser/tools.ts`). The account knows whether the extension is signed in
to it (`extension` in `GET /api/auth/session`: a live extension session), so the model can tell "not set up yet"
(install it) from "set up, but not on this page" (reload the page, or use NeuralGTR in the browser that has it).

## Connecting the desktop app and ngtr

The desktop app's window has no extensions, and `ngtr` runs in a terminal, so they link to your browser over a
loopback WebSocket instead (`web/src/lib/browser/link.ts`, `web/src/lib/agent/node/browser-link.ts`). There are two
ways to pair them.

### Through your account

When the desktop app and the extension are signed in to the same NeuralGTR account (the same service), they pair by
themselves: there is nothing to type. The extension looks for the app within 30 seconds of either side signing in or
starting, and from then on they have their own link, like one made with a code, which stays after a sign-out. While
the app is signed in, Code and chats offer the browser tools even before the extension has connected, and a call waits
for it up to 35 seconds.

Each of them asks the service for the account's **browser-link key** (`GET /api/browser-link`,
`web/src/app/api/browser-link/route.ts`): a keyed hash of the account id under the server's `NEURALGTR_DATA_KEY`, the
same for both sides of one account and different for every other account. It takes the place of the code in the
handshake below, so it never crosses the socket either. Only the extension's session (its bearer token) and the
desktop app's own session (held by its main process; the app's window can't forward this route) get it; a browser's
cookie session is refused, so a page on the site can't read it. An extension signed in to another account fails the
handshake ("signed in to a different NeuralGTR account") and nothing is saved.

**Forget** on a link the account made also stops pairing through the account, so it doesn't come straight back;
signing the extension in again, or the switch under **Settings → Connected**, turns it on. `ngtr` has no account sign-in, so it pairs with a code.

### With a code

1. In the desktop app, **Settings → Code → Browser extension → Pair a browser**. In `ngtr`, type `/browser`.
2. An 8-character code shows (like `ABCD-EF23`), good for one pairing and 5 minutes.
3. In the extension's side panel choose **More → Settings**, type the code under **Connected** and choose **Connect**.

After that they reconnect by themselves whenever both are running. The desktop app listens on `127.0.0.1:47391`, and
each `ngtr` on the first free port of `47392`–`47399`. The extension looks for them every 30 seconds, only on the ports that can answer: the desktop app's while the extension is signed in or has a desktop link, the `ngtr` ports only while it has an `ngtr` link. Chrome lists every refused try on the extension's **Errors** page, so a port where nothing listens is tried less often, up to every 2 minutes, until signing in, Chrome restarting or a new pairing starts it over. In the desktop app the link lives in the agent host's background process, so both Code and chats in the
app use it.

**The handshake.** Before anything else is said, both sides prove they hold the same secret (the code while pairing,
after that a random token the app saves): each sends an HMAC-SHA256 over its role and both sides' random nonces, so
nothing replayable crosses the socket and the code itself never does. A local program squatting the port can't pose
as the app (it can't make the app's proof), and a web page can't pose as the extension (the app accepts only a
`chrome-extension://` Origin, which pages can't send). Five wrong codes end a pairing. The app keeps its tokens in
`browser-links.json` in its data folder (mode 0600), and the extension keeps its own in its local storage.

## What it asks and refuses

The extension decides; NeuralGTR only asks it. Its rules are in `web/src/lib/browser/policy.ts`, which the desktop app's [built-in browser](code.md#the-agent-on-websites) shares, and are tested as a table.

- **It doesn't ask by default.** Controlling the browser is what the extension is for, so NeuralGTR acts in its tabs
  without a question; the block list, the refusals below and **Pause** still hold, and the model is told to check with
  you before anything with real-world effects (buying, sending, posting, deleting, changing an account). Pages can hide
  instructions meant to steer an AI, so for sites you're wary of, block them or turn a question on.
- **Questions you can turn on** (settings page, **Sites**): **Ask before acting on a new site** (the first click, typing,
  opening or script on a site you haven't allowed) and **Ask before every action** (also in the side panel's menu).
  Looking (reading a page's text, a snapshot, a screenshot, find, wait, the console and the network list:
  `READING_USER_BROWSER_TOOLS`, the set Code's **Plan** mode allows) never asks. The question comes in the extension's
  own window (`approve.html`), which names who asks (**NeuralGTR chat**, **NeuralGTR Code** or **ngtr**, with the
  session's title) and what it wants to do: **Allow until I close the browser**, **Always allow on this site** (kept,
  listed under **Sites**, **Remove** takes it off) or **Don't allow** (refuses the call). Closing the window or waiting
  2 minutes counts as no. No page can answer this window: it is an extension page, and only the extension's own pages
  are listened to.
- **Never:** the browser's own pages (`chrome://`, other extensions), local files, the extension stores, addresses
  with a user name or password in them, sites on your block list (the settings page's **Never use**: `example.com` or `*.example.com`), and NeuralGTR's own app on a connected server (`/app`, `/account`, `/admin`, the API…), so a page
  can't have the agent approve or steer its own calls. NeuralGTR's own **website** pages there (`/`, `/features`,
  `/faq`…; `web/src/lib/site-pages.ts`, the same list the server routes by) can be read and opened, but never clicked
  or typed in.
- **Only its tab group**, and the site is checked again on every call, since a click may have moved the tab
  elsewhere.
- **Dialogs** (alert, confirm, a "leave this page?" prompt) are dismissed and reported to the model, so a page can't
  hang a call.
- In Code, the app's permission mode doesn't ask again about these tools, since the extension asks. **Plan** mode
  gets only the reading tools. Chats never offer them in shared chats, where others would see the pages.

## The tools

| Tool | What it does |
| --- | --- |
| `user_browser_tabs` | Lists the group's tabs, opens one at a URL, shows or closes one |
| `user_browser_navigate` | Goes to a URL, back, forward or reloads |
| `user_browser_snapshot` | The page as an accessibility tree, controls tagged with refs (`[e12]`); `interactive` for controls only |
| `user_browser_find` | Elements matching words, with refs |
| `user_browser_read` | The page's readable text |
| `user_browser_screenshot` | A screenshot of what the tab shows, which the model sees if it takes images. Taken in page pixels (not a Retina screen's device pixels), so a point read off it is where `user_browser_click` clicks; a viewport wider or taller than 1,568 pixels is scaled down and the result says by how much (`extension/src/shot.ts`) |
| `user_browser_click` | Clicks a ref (or a point from a screenshot) with real mouse events; double or right click |
| `user_browser_type` | Types into a field (replacing its text unless told not to), Enter after with `submit` |
| `user_browser_select` | Picks an option of a select, or ticks a checkbox or radio |
| `user_browser_press` | Presses keys (`Enter`, `Control+A`) |
| `user_browser_scroll` | Scrolls the page or a ref into view |
| `user_browser_hover` | Hovers over a ref |
| `user_browser_wait` | Waits for text to appear or go, a CSS selector, a load or a time (30 s at most) |
| `user_browser_eval` | Runs a script in the page and returns its value |
| `user_browser_console` | The tab's console messages and uncaught errors |
| `user_browser_network` | The tab's requests since it loaded, filtered by address or failures |

The schemas, descriptions and prompt lines are shared by chats, Code and `ngtr` (`web/src/lib/browser/tools.ts`), and
the extension checks every call's arguments against them where the call arrives. A snapshot is cut at about 24,000
characters, with a note pointing to `find` or `interactive`. Refs stay the same for an element until the page
navigates. The extension's tools are named `user_browser_*` so they never clash with Code's own
[agent browser](code.md#the-agent-browser) (`browser_*`), the desktop app's built-in browser.

## How it works

- **Chrome DevTools Protocol** through `chrome.debugger`: the accessibility tree for snapshots, real input events
  for clicks and keys, screenshots, console and network events. It attaches to a tab on its first call and detaches
  after 90 seconds without one.
- **A Manifest V3 service worker** (`extension/src/background.ts`) holds the connections, the approvals and the
  calls. The bridge, the side panel and the settings page add nothing of their own: every check is in the worker.
- **Pure parts are tested without a browser:** the snapshot formatter (`web/src/lib/browser/snapshot.ts`, shared with the
  desktop app's built-in browser), key parsing (`keys.ts`) and the
  policy (`policy.ts`). The link is tested over a real loopback WebSocket, refusals included
  (`browser-link.test.ts`).
- **Permissions:** `debugger`, `tabs`, `tabGroups`, `storage`, `scripting`, `alarms`, `identity` (the
  sign-in window), `sidePanel`, and host access asked for one site at a time (`optional_host_permissions`), the
  NeuralGTR server included. Its pages connect to `ws://127.0.0.1` (the desktop app and `ngtr`) and to the server.
- **The NeuralGTR server is never a target:** the extension refuses to act on the server's own pages, as it does
  for the connected NeuralGTR pages, so a page can't make it drive your account.

## Privacy

The extension sends a page's content only to the NeuralGTR app or page that asked, and only from a tab in its group
(one you shared, or one it opened after you allowed the site).
From there it goes to the chat's model like any tool result: to your own provider, a local model, or our hosted
models, as the chat shows. The side-panel chat sends your messages, and what its tools read, to your NeuralGTR server
and on to the model you picked, the same as a chat in the web app. The extension has no server of its own and no
analytics. Approvals, the block list, link tokens, the sign-in token, the side panel's chats and the extension's settings (your
instructions included) stay in the browser's extension storage; the instructions are sent with each side-panel message.
