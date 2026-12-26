# Code on your phone

Status (2026-11-26): built, off on a server until `NEURALGTR_PHONE_RELAY=on`. Experimental, like the
[agent protocol](agent-host.md#the-wire) it carries.

This page covers following a NeuralGTR Code session from a phone: pairing it with the desktop app, the
encrypted channel between the two, the relay that passes it along, what a phone may do, and what the relay
sees. The phone gets a page, not an app: it opens a link from the desktop app and talks to the computer's
[agent host](agent-host.md) through a relay on a NeuralGTR server. Chatting with the computer's local models from a phone
uses the same pairing, channel and relay, with its own page and its own, separate pairings
([Local Anywhere](local-anywhere.md)).

## Contents

- [Pairing a phone](#pairing-a-phone)
- [The phone page](#the-phone-page)
- [Notifications](#notifications)
- [What a phone may do](#what-a-phone-may-do)
- [The channel](#the-channel)
- [The relay](#the-relay)
- [What the relay sees](#what-the-relay-sees)
- [Running a relay](#running-a-relay)
- [Code](#code)

## Pairing a phone

**Settings → Code → Phones and browsers** in NeuralGTR Desktop (`web/src/components/chat/phones-settings.tsx`):

1. Type the **relay address**: the `https://` address of a NeuralGTR server that runs the relay (yours, or ours).
   `http://` is only accepted for `localhost`. The field remembers the last one.
2. Choose its **access**: **Watch only**, **Answer and steer** or **Full control** ([remote.md](remote.md#access-levels)).
   It can be changed per device later.
3. Press **Pair a device**. The app shows a QR code and a link (with **Copy**) that stay valid for 10 minutes.
4. Scan it with the phone's camera. The phone page opens, joins, and the phone appears in the list named after the device ("iPhone",
   "Android phone"); the name can be changed.

From [`ngtr`](code.md#ngtr), `/phone` shows the same QR code and link in the terminal ([remote.md](remote.md#from-ngtr)).

A browser signed in to your account can skip the code: with **Connect through your account** on (the default), it lists
your synced sessions and **Continue on …** pairs with the session's computer; the computer asks in a native dialog
first, once per browser, or not at all if you choose so ([remote.md](remote.md#asking-once)).

The list shows each paired device with its access and **Remove**. Removing a phone forgets its key on the computer, so
it can't reach the host again even if it kept its own copy. A computer keeps up to 10 phones. Pairing needs the system
keychain: the keys are stored encrypted with it (`safeStorage`), never in the clear, and pairing fails with a message
when it isn't there.

Phones go through a relay only; there's no direct local-network connection. A page served over HTTPS can't open a
plain `ws://` address on the LAN, so a local mode would need the desktop app to serve the phone page itself with its own
certificate; the relay works the same at home, on mobile data and behind any router (decision in
[decisions.md](../project/decisions.md)).

## The phone page

`/pair` on the relay's server (`web/src/components/pairing/phone-app.tsx`), laid out for a phone:

- **Sessions:** each Code session on the computer, running ones first, then by last change, with a dot
  while a turn runs and "Waiting for your answer" when it needs one.
- **A session:** the transcript (Markdown, tool calls as one line each), live as the turn runs.
- **Approvals:** all of what is asked about, drawn by the same part as the desktop's card (`web/src/components/code/asked-call.tsx`): the command, page script or what an MCP server's tool is given, a patch, or an edit's
  file and its whole diff, with characters that can't be seen written out. Long lines go on below, and a box that scrolls says how many lines are below its edge. What the page can't show, such as a tool newer than the page, can only be denied there. Then **Allow** or **Deny**, and **Always** where the computer keeps such an answer (a command,
  an MCP tool, file edits).
- **Steer and stop:** a box that sends a message into the running turn (its buttons come once something is typed), the clock button
  that keeps it until the turn ends instead ([steering](code.md#steering)), and **Stop**. Messages waiting to be taken show under the transcript.
- **Notifications:** a switch that has the computer tell this phone when a session waits for an answer or finishes
  ([Notifications](#notifications)).
- **Unpair this phone** forgets the pairing on the phone.

The status dot in the header says whether the computer is reachable. The phone keeps its key in IndexedDB as a
non-extractable `CryptoKey`, so page scripts can use it but not read it out. The link's secret part is in the `#`
fragment, which browsers never send to a server, and the page removes it from the address bar as soon as it has read
it. Over plain HTTP the page can't use Web Crypto and says it needs HTTPS.

## Notifications

A paired phone can get a notification when a Code session waits for your answer or finishes while nobody is looking at
the computer (the same moments as [Attention](code.md#attention), whatever the computer's own sound and notification
settings). Turn it on with the **Notifications** switch on the phone page.

It is standard Web Push (RFC 8030, 8291, 8292), so it needs no account with Google, Apple, Mozilla or Microsoft and
costs nothing:

1. The phone asks the computer for its key over the pairing's encrypted channel. The computer makes a VAPID key pair
   for that pairing (`web/src/lib/agent/node/web-push.ts`) and keeps it with the pairing, next to the channel key.
2. The phone registers a small service worker for `/pair` (`web/public/pair-sw.js`), subscribes with the browser's push
   service using that key, and sends the subscription back over the channel (`web/src/hooks/use-phone-push.ts`).
3. When a session needs you, the computer posts to the phone's push service, signed with the pairing's VAPID key and
   encrypted for the phone's subscription keys.

| Who | Sees |
| --- | --- |
| The relay | nothing new: the request and the subscription travel sealed in the channel |
| The push service (Google for Chrome and Android, Apple for Safari, Mozilla for Firefox, Microsoft for Edge on Windows) | that a message went to this phone, when, and its size; never the text, which is encrypted for the phone |
| The phone | "Code is waiting for you" or "Code finished" with the session's title; tapping it opens the phone page |

Rules:

- **Only known push services.** The computer sends only to `https://` addresses on Google's, Mozilla's, Apple's and
  Microsoft's push hosts (`pushEndpointAllowed`); a subscription that names anything else (an intranet host, a local
  server) is refused, so a phone can't make the computer post somewhere else.
- **A cap.** At most 30 pushes per phone per hour; a message waits at most 4 hours for a phone that's off, and a newer
  one about the same session replaces one not yet delivered.
- **Turning it off.** The switch tells the computer to forget the subscription, then unsubscribes. **Unpair** on either
  side forgets it with the pairing. If the browser drops the subscription (site data cleared, notifications turned off
  in its settings), the push service answers 404 or 410 and the computer forgets it.
- **iPhone and iPad.** Safari offers Web Push only to a page added to the Home Screen; the page says so and how
  (Share → **Add to Home Screen**). Over plain HTTP there's no Web Push at all, and the page says it needs HTTPS.
- **Blocked.** If notifications are blocked for the site, the page says to allow them in the browser's site settings.

## What a phone may do

Least access by default (`PHONE_COMMANDS` in `web/src/lib/pairing/pairing.ts`). A device with **Answer and steer** may only:

| Command | What it does |
| --- | --- |
| `session.steer` | send a message into a running turn |
| `session.answer` | answer an approval or a question the agent asked |
| `session.stop` | stop a running turn |

It never starts a turn, changes a session's settings, deletes, rewinds, imports, or touches automations, so a lost
phone can't make the agent do new work. A watch-only phone sends no commands at all. **Full control** is the user's
choice per device and opens the whole Code workspace in the browser instead of this page ([remote.md](remote.md)). The host enforces this
(`serveHost`'s allowlist in `web/src/lib/agent/wire.ts`), not the phone page: anything else is answered "This client
can't do that." Computer access stays a native dialog on the computer, never on the phone.

## The channel

`web/src/lib/pairing/channel.ts`: Web Crypto, plus X25519 and ML-KEM-768 from the pure-JS noble libraries (`@noble/curves`,
`@noble/post-quantum`), so it runs the same in the phone's page and the desktop app.

- **Pairing (v2, hybrid post-quantum):** the desktop makes an X25519 key pair and a random room id. The link carries
  `#v=2&r=<room>&k=<desktop X25519 public key>`. The phone makes an X25519 key pair and an ML-KEM-768 key pair and
  sends `join`: both public keys and a proof sealed with a key from the X25519 secret alone. The desktop accepts only
  a proof that opens, encapsulates a second secret to the phone's ML-KEM key and answers `welcome` with the ciphertext
  and a confirmation sealed with the final key. The phone checks that confirmation before it keeps the pairing.
- **Key:** HKDF-SHA256 over both secrets, X25519 then ML-KEM (salt: the room; info: both X25519 keys and hashes of
  the ML-KEM key and ciphertext), giving an AES-GCM-256 key. Traffic recorded today stays sealed even if X25519 is
  broken later by a quantum computer, as long as ML-KEM holds. The proof (the device's name and what it joins for) is
  sealed under X25519 alone.
- **Why the ML-KEM key isn't in the link:** it is 1,184 bytes, which would make the QR code too dense to scan on a
  screen or in a terminal. So it travels in `join`, and pairing takes one more message.
- **Older computers:** a phone still joins a v1 link (`#v=1`, ECDH P-256 alone, no `welcome`) from a computer on an
  app from before v2. New offers are always v2. Pairings made before keep their key and keep working.
- **Frames:** every message is AES-GCM sealed with a fresh IV. The additional data binds the room, the direction and
  both sides' connection nonces and a counter that only goes up, so a frame can't be replayed, reordered, reflected
  back to its sender or carried into another room or connection. Big messages go in 256 KB parts (32 MB at most).
- **Reconnects:** each side opens with a fresh nonce; when either reconnects, both start new counters and the phone
  subscribes again with the last event it has, getting only what it missed ([the wire](agent-host.md#the-wire)).

## The relay

`web/src/lib/server/relay.ts` and `web/src/app/api/relay/[room]/route.ts`:

- `GET /api/relay/<room>?as=desktop|phone` is a server-sent event stream of frames for that side. A new listener for
  a side replaces the old one (a reloaded page).
- `POST /api/relay/<room>?as=…` sends one frame to the other side: 204, or 409 when the other side isn't connected.
- No account is needed: the room id is random and the frames are sealed, so knowing a room gives nothing to read.
- It keeps nothing: rooms live in the web process's memory while someone is connected.

| Cap | Value | Answer |
| --- | --- | --- |
| Frame size | 512 KB | 413 |
| Frames per side of a room | 600 a minute | 429 |
| Bytes per room | 256 MB a day | 429 |
| Rooms on the server | 5,000 | 503 |
| Listens per IP | 60 a minute | 429 |
| Posts per IP | 3,000 a minute | 429 |

## What the relay sees

It can't read or change what the phone and computer say to each other. It does see, and could log:

- the room id, and when each side connects and disconnects;
- the size and time of each frame;
- the IP addresses of the phone and the computer.

So the relay knows that a computer and a phone are talking and how much, not what about. Don't describe it as more
than that ([direction.md](direction.md#1-private-by-default)). The web app writes none of this to its logs.

## Running a relay

Set `NEURALGTR_PHONE_RELAY=on` in the web app's environment (on Modal, the `neuralgtr-web` secret;
[hosting.md](../operations/hosting.md#web-app-settings-for-hosting)). Without it the routes answer 404 and the desktop
app says the server "doesn't run the phone relay".

**Cost:** it runs in the web container that is already up, with no new service: only that container's CPU and
network time, which the caps above bound. An open phone page keeps one stream open, so it keeps a Modal CPU container
awake while it's open (about $0.06 an hour, [hosting.md](../operations/hosting.md#credits)). It needs one web process
(rooms are in memory); several replicas would need a shared pub/sub first.

## Code

| Part | Where |
| --- | --- |
| Channel (pairing, keys, frames) | `web/src/lib/pairing/channel.ts` |
| Relay client (stream, backoff, posts) | `web/src/lib/pairing/relay-client.ts` |
| Pairing type, phone commands, limits | `web/src/lib/pairing/pairing.ts` |
| Phone page state machine, key store | `web/src/lib/pairing/phone-machine.ts`, `phone-store.ts`, `web/src/hooks/use-phone.ts` |
| Pairing dialog state machine | `web/src/lib/pairing/pair-machine.ts` |
| Relay server and route | `web/src/lib/server/relay.ts`, `web/src/app/api/relay/[room]/route.ts` |
| Host side: one connection per phone | `web/src/lib/agent/node/phones.ts` (in the agent host's process) |
| Stored pairings, IPC | `desktop/src/code/agent-host.ts` (`phone:*` channels) |
| UI | `web/src/components/pairing/phone-app.tsx`, `web/src/components/chat/phones-settings.tsx` |
