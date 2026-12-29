---
title: Accounts and sync
description: An optional NeuralGTR account syncs your chats, memories and settings across devices, encrypted, and adds passkeys, sharing and scheduled chats.
section: privacy
order: 10
reviewed: 2026-11-30
sources: docs/product/accounts.md, docs/product/sync.md
---

You never need an account to chat. Signing in adds a few things that need one place to keep your data.

## What an account adds

- **Sync**: your chats, projects, memories and settings on every device you sign in on.
- **Your provider keys** in your account, encrypted, instead of one browser ([Bring your own provider](/providers)).
- **Shared chats** with other people ([Shared and group chats](/sharing)).
- **Scheduled chats** that run at a time you choose.

Each of these is a switch in **Settings → Your data**, in the browser and in the desktop app, so you can turn off what you don't want on that device.

## What syncs

Saved chats (with their attachments), projects, memories and settings. Your location stays on each device, and **private chats never sync**.

Each account has its own encryption key. Synced data is encrypted with it on our server, so a copy of the database or a backup can't be read. It's server-side encryption, so the running server can read it to send it back to you; see [Privacy](/privacy#what-encryption-does-and-doesnt-do).

When you sign out, the browser's copies are removed (after one last sync), so the next person on that computer doesn't see them. If you turned sync off there, chats that were never synced stay.

## Keeping your account safe

In **Account**:

- **Passkeys**: sign in with your fingerprint, face or device PIN instead of a password.
- **Two-step sign-in** with an authenticator app, with recovery codes.
- **Devices**: every place you're signed in, each with **Sign out**.
- **Recent activity**: sign-ins and security changes. A sign-in from a new kind of device is marked.

New passwords are checked against known data breaches.

## Your data

Both are in **Settings → Your data**. **Export account data** downloads everything: your profile, devices, usage and your synced chats, projects, memories and settings. **Delete account** deletes it all, including its encryption key.
