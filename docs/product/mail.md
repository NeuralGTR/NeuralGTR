# Account email

The emails the web app sends about an account, and the one module everything sends them through: links that confirm an
address, **Forgot password?** links and security alerts. It covers setup, what is sent, privacy, the cost and the cap,
and the code.

## Setup

Email is off until it is configured; with it off, nothing changes (admins hand out set-password links, as before).
The web app sends through [Resend](https://resend.com)'s HTTP API, chosen for a simple API with no SDK needed, a
free plan that fits an account service this size, and per-domain sending with SPF and DKIM set up from its dashboard
(docs/project/decisions.md, "2026-12-06: Account email through Resend").

1. In Resend, add the sending domain (e.g. `neuralgtr.com`) and add the DNS records it shows (in Cloudflare: **DNS →
   Records**). Add a DMARC record too ([hosting.md](../operations/hosting.md#email)).
2. Make an API key with **Sending access** for that domain only.
3. Set these on the web app ([hosting.md](../operations/hosting.md#web-app-settings-for-hosting)):

| Setting | Value |
| --- | --- |
| `NEURALGTR_RESEND_API_KEY` | the key (`re_…`); never logged or sent to the browser |
| `NEURALGTR_MAIL_FROM` | the sender, on the verified domain: `NeuralGTR <noreply@neuralgtr.com>` |
| `NEURALGTR_MAIL_REPLY_TO` | optional: where replies go, e.g. `hello@neuralgtr.com` |
| `NEURALGTR_MAIL_DAILY_CAP` | optional: emails per UTC day (default 90) |
| `NEURALGTR_SITE_URL` | the site's address; links in emails point here (default `https://neuralgtr.com`), so a self-hosted server sets its own |

Both the key and a valid `from` address are needed; with only one, email stays off. For local development,
`NEURALGTR_MAIL=log` prints each email to the server's log instead of sending it; it is ignored when
`NODE_ENV=production`, so reset links can't end up in a production log.

## What it sends

Only emails about the account itself, never ads or newsletters
([direction.md](direction.md#1-private-by-default), the [Privacy Policy](web.md#terms-and-privacy-policy)):

| Email | When | To |
| --- | --- | --- |
| **Confirm your email address** | sign-up with a password, an email change, or **Send a new link** on the Account page ([below](#confirming-the-address)) | the address to confirm |
| **Set a new password** | someone asks on `/login` → **Forgot your password?** | the account's address |
| **New sign-in** | a sign-in from a device kind the account hasn't used in 180 days (the same check that marks it in **Recent activity**, [accounts.md](accounts.md#for-each-person-account)) | the account's address |
| **Password changed** | a password change, or a set-password link used | the account's address |
| **Email changed** | the sign-in email changes | the **old** address, so its owner hears of it |
| **Two-step sign-in turned off** | two-step sign-in turned off | the account's address |

Security alerts go only to a **confirmed** address: until it is confirmed, the address may belong to someone who never
made the account, and they shouldn't get mail about it. Each alert says what happened, when (UTC) and, for a sign-in, the device and IP address, and links to the Account
page to set a new password and sign out every device. The emails are plain text with a simple HTML copy of the same
lines; their words are the `mail` message catalog (`web/src/messages/en/mail.json`).

### Confirming the address

An account made with a password starts with its address **unconfirmed**, and is sent a link to confirm it; so is a new
address after an email change. An account made with Google starts confirmed (Google has verified the address), and
accounts from before confirmation existed count as confirmed.

- The link (`/login?confirm=TOKEN`, only its hash stored) works for **24 hours**. The page posts the token
  (`POST /api/auth/confirm-email`), so a mail app that opens links to preview them confirms nothing. Opening it again
  only says it's done.
- It confirms the address it was sent to and nothing else: after an email change, a link to the old address does
  nothing.
- The Account page shows an unconfirmed address with **Send a new link** (`POST /api/account/email/confirm`): at most
  one link per address every 10 minutes, and 5 requests per account an hour.
- Until the address is confirmed, the account gets no security alerts, and can't share chats
  ([sharing.md](sharing.md)), since anyone with a share's link can open it. Everything else works as usual.
- On a server that sends no email nothing waits for a confirmed address, since nobody could confirm one.

Code: `sendEmailConfirmation` and `confirmEmail` in `web/src/lib/server/accounts/users.ts`, `users.email_verified_at`
and the `email_verifications` table.

### Forgot password

**Forgot your password?** on `/login` shows only when the server sends email (`mail: true` from `/api/auth/session`).
It asks for the address and always answers the same way: "If it has an account, a link is on its way". The email is
sent in the background, so neither the reply nor how long it takes tells whether an address has an account.

- The link is the same kind an admin makes (`/login?reset=TOKEN`, only its hash stored), but works for **1 hour**
  instead of 24, once. Asking again replaces the earlier link.
- At most one link per account every 10 minutes, and 5 requests per network every 15 minutes
  (`POST /api/auth/forgot`, `requestPasswordReset` in `web/src/lib/server/accounts/users.ts`).
- Only active accounts get one; a suspended account gets nothing (and the same answer).
- With the bot check on, the form shows it first ([accounts.md](accounts.md#bot-check)).
- Using it signs out every device and sends the **Password changed** alert. A request shows in the account's Recent
  activity (`account.reset_request`).

## Privacy

- Resend gets the recipient's address and the email itself, nothing else, and is listed among the processors in the
  Privacy Policy. Emails carry no tracking pixels or rewritten links: open and click tracking stay off in Resend.
- The database keeps only a count of emails per UTC day (`mail_days`), never an address or what was sent. The server
  log records each email's kind and whether it went, never the address or content.
- Links in an email always use `NEURALGTR_SITE_URL`, never the request's `Host` header, so a forged request can't make
  a reset email point at another site.

## Cost and cap

Resend's prices, as listed on 2026-12-06 ([resend.com/pricing](https://resend.com/pricing)): the free plan sends 100
emails a day; **Pro** is $20 a month for 50,000, then $0.90 per 1,000.

`NEURALGTR_MAIL_DAILY_CAP` (default 90, under the free plan's 100) stops sending for the rest of the UTC day once
reached, counted atomically in the database so several web processes share one count. A loop, a bug or someone asking
for reset links over and over can't run up a bill. Every sign-up with a password sends one email, so a server open to
the public should turn on the bot check ([accounts.md](accounts.md#bot-check)): otherwise scripted sign-ups can use up
the day's emails before real people's reset links; past the cap an email is skipped and logged (`[mail] daily cap
reached`), and the app goes on as it would without email. Raise the cap together with the plan.

## How it works

- **`web/src/lib/server/mail/mail.ts`** is the one way to send: `sendMail(to, message)` picks the transport from the
  settings, takes one of the day's sends, renders and posts the email. It never throws: an email is a courtesy on top
  of what the app already did (the link exists, Recent activity shows the sign-in), so a failure is logged and returns
  `{ ok: false, reason }`. `mailEnabled()` says whether this server sends at all; `mailLink(path)` makes an email's
  links.
- **`web/src/lib/server/mail/templates.ts`** holds every email as one case of the `MailMessage` union (subject, text and
  escaped HTML from the same lines). A new kind of email is a new case there and a new block in `mail.json`.
- Account code sends alerts with `accountAlert` (`users.ts`), which doesn't wait for the email.
- Tests: `web/src/lib/server/mail/mail.test.ts` (Resend's API stubbed as `fetch`: what is posted, the cap, failures,
  the forgot-password route's same answer and per-account limit, confirmation links, alerts only to confirmed
  addresses).

To use it for something new, add the message to the union and the catalog, then call `sendMail` where the event
happens. Anything that isn't about the account (newsletters, product news) needs the owner's decision and a change
to the Privacy Policy first.
