# Local Anywhere

Status (2026-12-11): built, wherever the relay runs (`NEURALGTR_PHONE_RELAY=on`); in the desktop app since
0.2.0 (`ANYWHERE_OUT` in `web/src/lib/site.ts`, which the website, the comparison and the model read). The desktop app,
`ngtr` and the browser extension's side panel can use another computer's models too (2026-12-11).

Local Anywhere lets a phone, any browser, another computer's desktop app, `ngtr` or the browser extension chat with the local models on your own
computer. The desktop app serves them; the other device shows them in its model picker or `ngtr models`. This page covers how it works, both
sides of it, connecting through an account, what is private and what it doesn't do. Pairing, the encrypted channel and the
relay are the ones [Code on your phone](phone.md) uses.

## Contents

- [Using it](#using-it)
- [How it works](#how-it-works)
- [On the computer](#on-the-computer)
- [On the other device](#on-the-other-device)
- [Through your account](#through-your-account)
- [Sharing with other people](#sharing-with-other-people)
- [What is private](#what-is-private)
- [Limits](#limits)
- [Code](#code)

## Using it

1. In NeuralGTR Desktop, get a model in **Settings → Models → On this computer**. **Local Anywhere** is on there from the start.
2. Press **Connect a phone or browser** and scan the code, or open the link in another browser. It works once, for 10 minutes.
3. The page that opens connects and offers **Start chatting**. The computer's models are in the model picker, under
   **Local Anywhere**, with the computer's name.

On a device that can't scan it (another computer's desktop app, `ngtr`), paste the link under the code instead
([On the other device](#on-the-other-device)). A browser or desktop app signed in to the same account needs no code: the computer is listed in **Settings → Models → Your computers**
([Through your account](#through-your-account)). The computer must be awake with NeuralGTR open; a window isn't needed.

## How it works

The browser sends the app's own model requests (`/api/chat`, its title, summary, memory and skill-draft helpers, and the
[background replies](web.md#background-replies)) over the pairing's encrypted channel instead of to the website's server.
The computer's agent host checks each one and passes it to the desktop app's own bundled server, which loads the model and
answers, as if the chat were open on the computer. So streaming, thinking, pictures and tools work as they do there.

- **A reply survives a dropped connection.** Lock the phone or change networks mid-reply: the computer writes it to the end,
  and the page reads on from the last word it has, also after a reload.
- **Pieces are numbered**, so one the relay lost is noticed and read again instead of leaving a hole in the text.
- **The link closes itself** after a quiet spell and opens again with the next message.

A model's id is `ext:anywhere<computer>:<model>`, the shape of a user's own connection, so the features that work with any
model work with these ([providers.md](providers.md)).

## On the computer

**Settings → Models → On this computer → Local Anywhere** (`app/crates/ngtr-app/src/anywhere_settings.rs`):

| Setting | Default | What it does |
| --- | --- | --- |
| Local Anywhere | on (owner, 2026-12-31) | Whether connected browsers are answered at all. Nobody gets in before a device is connected or allowed. Turning it off disconnects them; their pairings stay |
| Website or server | neuralgtr.com | Where the other device opens NeuralGTR; its relay is used |
| Connected devices | none | Each with the day it connected and a remove button; 10 at most |
| Browsers signed in to your account | Ask me | A native question on this computer, or **Let them in** with a notification |
| Keep this computer awake | off | Stays awake while Local Anywhere is on and a device is connected. Off, it stays awake only while it answers |

With it on, closing the last window keeps the app in the tray, which says **Local Anywhere is on**
([desktop.md](code.md#running-without-a-window)).

A pairing made here is for models only. It can't be turned into a Code pairing, and the computer refuses everything that
isn't on the list in `web/src/lib/pairing/anywhere-protocol.ts`:

- the model must be a local one that the computer offers, so hosted models and the computer's API keys are out of reach;
- only known fields of a request are passed on, and pictures and videos only as data, never as an address to fetch;
- a background reply can be read, steered or stopped only by the device that started it;
- at most 8 requests at once per device.

The settings live in the main process (`desktop/src/code/local-anywhere.ts`, `local-anywhere.json` in the app's data). The
device keys are encrypted with the system keychain; without one, connecting a device says so and stops.

## On the other device

The browser app, the desktop app's window, `ngtr` and the browser extension use one client (`web/src/lib/pairing/anywhere-client.ts`). They
differ only in where they keep the pairing and which relay they can reach:

| Device | How it connects | Where the pairing is kept | Relay |
| --- | --- | --- | --- |
| Browser app | Scan the code, paste its link, or **Connect** a computer in the account | IndexedDB, key not extractable | The site's own (a link must be for that site) |
| Desktop app | Paste the link, or **Connect** a computer in the account | IndexedDB, key not extractable | The account service's, forwarded by the main process (below) |
| Native desktop app ([desktop-core.md](desktop-core.md)) | As the desktop app | `computers.bin` in its data folder, sealed by the system keychain | As the desktop app |
| `ngtr` | `ngtr models connect '<link>'` ([desktop.md](code.md#ngtr-and-your-account)) | `computers.json` in `ngtr`'s folder (0600) | The link's own site, reached directly |
| Browser extension | Paste the link in its **Settings → Your computers** ([browser-extension.md](browser-extension.md#the-side-panel-chat)) | The extension's IndexedDB, key not extractable | The server it's set to, or the link's own site once Chrome lets the extension reach it (asked when you paste) |

In the desktop app the window may only call its own address, so the main process forwards its relay requests to the
account service's relay (`relayForward` in `desktop/src/account.ts`), signed in or not, without the session: only a room's
listening stream and its posts, and only as the device that uses a computer (`as=phone`, `relayPath` in
`desktop/src/account-rules.ts`). A link made for another site is refused with a message saying so. The app's own computer
is left out of the account's computers it offers to connect.

**Settings → Models → Your computers** lists connected computers with how many models each has and whether it can be reached,
with **Check** and a remove button. The model picker shows their models under **Local Anywhere** and a **Your computer** button.
The list is remembered, so the models stay in the picker while the computer is off; a message then says the computer
couldn't be reached and what to check.

The pairing's key is kept in this browser's IndexedDB as a key that page scripts can use but not read out. Removing a
computer there deletes it.

What a chat with one of these models does differently:

- **Documents, knowledge bases and memories are searched by words only.** Search by meaning would send their text to the
  embedding server.
- **Web search** runs from the computer when the app searches before answering. When the model calls the search tool itself,
  the search words go through the website, as in any chat. Never the chat itself.
- **Scheduled chats** don't offer them: those run on the server, which can't reach the computer.

## Through your account

With both signed in to the same account and **Local Anywhere** on, the computer lists itself in the account with a one-time
public key, as it does for Code ([remote.md](remote.md#pairing-through-your-account)), and says that it shares models. A browser
shows it under **In your account** with **Connect**. The computer then asks in a native dialog, showing the browser's name and
a six-digit code that the browser shows too. **Don't ask again** (or **Let them in** in the settings) lets later browsers of the
account in without the question, with a notification each time. Doing so trusts the account, and the service that keeps
the list, with the use of the computer's models.

## Sharing with other people

The computer can share its models with other people too: friends, a family, a team or a small business. In the desktop
app, **Settings → Code → Local Anywhere → People you share with** invites a person by name, with a daily limit (200
messages by default, or none) and how long it lasts (a day, a week, 30 days or until you remove them). The invite is a
link like a device's, but it works for 24 hours instead of 10 minutes, so it can be sent by message. The person opens it
in any NeuralGTR (a browser, the desktop app, `ngtr`, the extension) and the computer's models show in their picker, with
how many messages are left today.

- **A guest is a person, not one of your devices.** Guests are listed apart from your devices and counted apart (up to 20,
  `MAX_GUESTS` in `lib/pairing/guests.ts`). They can use the models only: never Code, the computer's files or its terminal,
  whatever the computer's own devices may do.
- **The computer keeps the rules.** Each message a guest sends is checked by the computer before it reaches the model
  (`guestRefusal`): past the end date it answers 403, past today's limit 429, and the count is kept in the app's data
  (`guest-usage.json`), counted per day on the computer's clock. Changing the limit, or **Remove**, takes effect at once.
- **What the host sees.** The messages are end-to-end encrypted between the guest and the computer, as for your own
  devices, so the relay can't read them; the computer, and so its owner, can. The app tells the guest whose computer it is.
- **The computer must be on**, with the desktop app running, as for your own devices. To share a model that runs
  elsewhere (a server, a provider key) with people who are signed in, share a connection from the account instead
  ([sharing.md](sharing.md#shared-models)).

## What is private

- Messages between the browser and the computer are end-to-end encrypted with a key only the two have. The relay can't
  read or change them. It sees what it sees for Code: room ids, frame sizes and times, and IP addresses
  ([phone.md](phone.md#what-the-relay-sees)).
- The page itself comes from the website or server you open, like the rest of the browser app, so that server is trusted
  to send honest code. Someone who doesn't want to trust ours can run their own.
- Chats are saved as any chat of that browser is: in the browser for guests, or synced to the account, encrypted on the
  server, when signed in ([sync.md](sync.md)). A **Private** chat isn't synced.

So say "end-to-end encrypted between your phone and your computer". Don't say that a synced chat never reaches our servers.

## Limits

- The relay passes 256 MB a day and 600 messages a minute each way per device ([phone.md](phone.md#the-relay)); a very large
  attachment is refused with a message.
- `ngtr` and the browser extension connect by link only, not through the account.
- A Code session uses the models of the computer it runs on, not another computer's.
- A model's provider options (Settings → Models, per model) are those set on the computer.
- Closing a laptop's lid puts it to sleep whatever the setting.
- The computer needs the desktop app running; a server without a screen can't share models yet. That needs the agent
  host to run without the app (`ngtr serve`, [roadmap](../project/roadmap.md)) and a model server there. Such a server will
  let a device in from its terminal, with the pairing code shown there
  ([decision](../project/decisions.md#2026-12-11-a-server-without-a-screen-approves-a-device-with-a-code-in-its-terminal)).

**Cost:** the relay runs in the web process that is already up, under the caps above, so there is nothing to pay per use.

## Code

| Part | Where |
| --- | --- |
| What may be asked, and the messages | `web/src/lib/pairing/anywhere-protocol.ts` |
| The computer's side | `web/src/lib/agent/node/anywhere.ts`, started by `phones.ts` in the agent host |
| Settings, awake, native question | `desktop/src/code/local-anywhere.ts`, `agent-host.ts` (`anywhere:*`, `phone:*` channels) |
| The other device's link | `web/src/lib/pairing/anywhere-machine.ts` (states), `anywhere-link.ts` (driver), `anywhere-client.ts` (`AnywhereReach`, `readLink`), `anywhere-store.ts` (`ComputerStore`), `saved-computers.ts` (one kept as text), `anywhere-connect.ts` (connecting, for the page and the native app) |
| The desktop window's relay | `desktop/src/account.ts` (`relayForward`), `account-rules.ts` (`relayPath`) |
| `ngtr`'s pairings | `desktop/cli/computers.ts` |
| The extension's relay and its **Your computers** section | `extension/src/computers.ts`, `extension/src/pages/settings.ts` |
| Which way a model request goes | `web/src/lib/chat/model-fetch.ts` |
| Model ids and list | `web/src/lib/models/anywhere.ts`, `web/src/hooks/use-anywhere.ts` |
| Screens | `app/crates/ngtr-app/src/anywhere_settings.rs`, `web/src/components/chat/anywhere-computers.tsx`, `web/src/components/pairing/anywhere-page.tsx` (`/pair/models`) |
