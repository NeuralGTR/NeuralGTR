# Switching the desktop app from Electron

Every step that takes NeuralGTR Desktop from the Electron app to the native one ([desktop-core.md](desktop-core.md)), in order, with who does it and how it
is undone. **Status (2026-12-31): switched, kept as a record.** The move of the data that it describes is gone from the code since then, too. 0.7.0 came out on 2026-12-30 with both apps, and the Electron app has left the repository since ([what its copies still get](desktop.md#the-electron-app)). The names with "native" in them went too ([its name](desktop-core.md#its-name)). The steps
below are as they were planned; what they call prepared or not released is no longer so.

**We** are those who work on the code. **CI** is GitHub Actions. **The owner** alone can do what needs an account, a key, money, a release or a decision.
Nothing in this list is started by the step before it: each waits for the owner's yes where it says so.

## Contents

- [What is decided](#what-is-decided)
- [What can't be undone](#what-cant-be-undone)
- [Without a beta](#without-a-beta)
- [Before the release](#before-the-release)
- [The release](#the-release)
- [After the release](#after-the-release)
- [Going back](#going-back)

## What is decided

By the owner on 2026-12-26 ([decision](../project/decisions.md#2026-12-26-the-native-app-becomes-neuralgtr-without-a-beta)):

- **The native app's name is NeuralGTR.** "NeuralGTR Native" was only for telling the two apart while both are built.
- **Electron ends when the native app is ready.** It isn't kept beside it with fixes.
- **There is no beta.** The first native release is a stable one for everyone.
- **The built-in browser's engine is in the first version,** so its open steps come before the release.

And on 2026-12-27 ([decision](../project/decisions.md#2026-12-27-the-switch-from-electron-begins)):

- **The engine is packed into the app,** not fetched on first use.
- **Links start with `neuralgtr://`.**
- **Chats and settings move over when the person asks for it.** On macOS the Electron app also writes a private copy into its own data folder, as the new app takes its place there.

Open, and the owner's to decide:

| Question | Proposed | Why |
| --- | --- | --- |
| One version and tag for both apps, or one each? | **One.** The Electron app's last version and the native app's first one have the same number and come out under the same tag. After it, a tag has the native app and `ngtr` only | Electron stops, so there is nothing to version apart. The workflow is built that way, and users see one row of versions |
| The address of the update feed | The website's `/updates/native/latest.json` | It is fixed in every build, so changing it later means installing again by hand |
| What keeps its own identity under the new name | The bundle id, the team that signs the Mac app, the data folder, the keychain entry and the names of the Linux packages stay as they are | The two apps' data must never mix, and a later change would need a move of users' data that isn't built. With another id or team macOS would ask every user for their password ([the keychain](desktop-core.md#the-keychain)) |

## What can't be undone

- **A version that was published.** Its number is never used again. The native app refuses an older or equal version, so a bad one is followed by a
  higher number, also when that holds the older code.
- **The keys and the address in a build.** An installed app takes updates only from the feed and the keys it was built with. If the private key is lost
  or the address goes away, those copies must be installed again by hand.
- **What an app already did with a user's data.** So the native app has a data folder of its own, and the handover only reads the Electron app's.

## Without a beta

**What it costs:** a beta is where other people's computers find what ours don't: rare graphics cards and drivers, screen readers and input methods, company
networks and virus scanners, large and old chat histories, many days of use without a restart. None of the checks below stands in for that. So some faults will
reach users first, and a fault in the copying or the updating reaches those who trusted us with their data.

**What replaces it,** as far as anything can:

| Instead of | We have |
| --- | --- |
| Many computers | Every trial green on macOS, Windows and Linux, on both processors where GitHub has both: starting, use as a person would, updating, uninstalling, and the handover ([Using a package](desktop-core.md#using-a-package)) |
| A first real update | [The rehearsal](desktop-core.md#a-rehearsal) of a release and an update, the last time with real signatures on every system |
| People who report faults | The owner's own use of the finished packages, with their own chats, for as many days as they want |
| Going out to few at first | Updates reach copies over seven days. **That doesn't hold back the first release:** whoever downloads it has it at once. The Electron app's last version does go out over days, and with it the message that the new app is here |
| Stopping it | The release is marked **Pre-release**: the website and both feeds go back to the version before. Copies that are installed already stay as they are until the next version |

A fault that loses or mixes data, or an app that can't update itself, stops the release at any point. Nothing else does by itself: the owner decides.

## Before the release

All of it must be true. The order is ours to change, but for the last three.

| # | What must be true | Who | How it is undone |
| --- | --- | --- | --- |
| 1 | Every row of [the checklist](desktop-parity.md) matches on macOS, Windows and Linux, or is a gap the owner accepts | We; the owner accepts gaps | Nothing to undo |
| 2 | The app is called NeuralGTR everywhere a user sees it, and what identifies its data hasn't changed, held by a test | We; the owner says yes to the design | Before the release: revert. After it: the shown name can change again, what identifies it can't |
| 3 | The browser's engine is ready: packed into every package, a Chromium that gets security fixes and a routine for them, the question of patents, and websites switched on where the proof passes ([what is open](../operations/security.md#switching-websites-on)) | We; the owner for the patents and the switch | The switch off again, in the next version |
| 4 | The handover is on in both apps, after a security review. It is on in the code since 2026-12-27, without a variable; no released Electron version has it yet, so the last one (row 5) has to come out for it. A user who replaced the Electron app first is told how to get their chats: that is built | We; the owner says yes | Off again in both, in the next version of each |
| 5 | The Electron app's last version is ready: it says that the new app is here and offers the copy, in every language. It never installs or deletes anything by itself. The message is [written](desktop.md#the-electron-app) and shows by itself once a release has the native app. No earlier version has it, so [both apps come under one tag](desktop-core.md#in-a-release): 0.7.0 is a Mac's or Linux copy's next update, and it moves from there. On Windows no version before 0.6.2 opened, so there is nothing to move there | We | Not released yet: nothing to undo |
| 6 | The Terms of Service, the Privacy Policy and the promises in [direction.md](direction.md) are true of the native app | We draft; the owner says yes to the text | The older text again, with a new `LEGAL_VERSION` |
| 7 | The website goes on serving Electron copies after a release without Electron files: their update feed and the Linux repositories give the newest release that has theirs, not the newest of all. Otherwise `apt update` fails on users' computers. [It is written](desktop.md#the-electron-app) and tested, not deployed | We; the owner allows the push, which deploys the website | Revert |
| 8 | The server answers the native app's feed. [It is written](desktop-core.md#the-served-feed), not deployed | We; the owner allows the push | Revert. While no build has the address, nobody asks for it |
| 9 | A pair of update keys is made (`release.mjs key`), and a second pair as a spare. The private ones are kept in two safe places | The owner | Before the release: make others. After it: sign with the spare, and leave the lost one out of the next version |
| 10 | `NGTR_UPDATE_SIGNING_KEY` is in the repository's secrets, `NGTR_UPDATE_FEED` and `NGTR_UPDATE_KEYS` are in its variables | The owner | Delete them; no release can be made then |
| 11 | Signing is there: the Mac certificate and the notarization key the Electron app uses, and one for Windows once it [is set up](desktop.md#signing-on-windows). Until then the Windows app goes out unsigned, as the Electron one does, and says so | The owner | Withdraw a certificate with whoever gave it. What it signed may stop opening |
| 12 | The download page, the docs, the README and the release notes are written for the new app, in every language, and wait | We; the owner approves them | Nothing is public yet |
| 13 | Every trial is green on the commit that will be released ([Using a package](desktop-core.md#using-a-package)) | The owner allows the push, CI runs them, we fix | Nothing to undo |
| 14 | The release is rehearsed on every system with the real signatures and a feed of its own: built, signed, updated, drafted. [Without them it passed](desktop-core.md#a-rehearsal) on a Mac. On a Mac that never had the app, macOS asks nothing about the keychain: not at the first start, not after the update, not after the handover. [CI can't show that](desktop-core.md#the-keychain-in-the-trial), as only a certificate from Apple has a team | We and CI; the owner for the signing | Delete the draft. A tag that was pushed for it isn't used again |
| 15 | The owner has used the finished packages, moved their own chats over with them, and says yes | The owner | Nothing to undo |

## The release

| # | Step | Who | How it is undone |
| --- | --- | --- | --- |
| 16 | `ci.yml` and `browser-engine.yml` are started by hand on the commit and pass, or [the release is refused](desktop-core.md#in-a-release). The variable `NEURALGTR_NATIVE_RELEASE` is set to `on`, and the version's tag is pushed. CI makes one draft with [the native packages](desktop-core.md#in-a-release), the last Electron version and `ngtr` | The owner sets the variable and allows the tag | Delete the draft and the variable. The number isn't used again |
| 17 | The draft is checked: every file is there, signed (on Windows once there is a certificate), and starts on a clean computer | We and the owner | As above |
| 18 | It is published | The owner | Mark it **Pre-release**, then a higher version. Everyone's Electron app and its data are still there |
| 19 | The website, the docs and the README give the native app | We; the owner allows the push | Revert |
| 20 | Homebrew's cask and winget have it, and its own [Linux repositories](desktop-core.md#linux-repositories) came with the release. winget's request and store entries need an account | `release-channels.yml` sends them; the owner for the accounts and stores | Homebrew: the older entry again. The repositories: with the release itself. winget and the stores: a request to them, which takes days |

## After the release

| # | Step | Who | How it is undone |
| --- | --- | --- | --- |
| 21 | Faults users report are fixed in the next version | We; the owner publishes | The next version |
| 22 | Electron leaves the repository: its window, preload, packaging, workflows and docs. What the native app's host runs (`desktop/src/app-host/` and what it uses) and `ngtr` stay | We; the owner says yes | Revert the commit. The last packages stay on GitHub |
| 23 | The Electron feed and the Linux repositories go on answering old copies with the last Electron version, so that they find it and its message. The website reads the newest 100 releases, so before that many came after the last Electron one, it has to read further back | We | Not turned off while copies still ask |

**After step 22 a serious security fault in the Electron app has no fix.** Its users are told so in its last version, and the answer is to move to the new
app. Until step 22 a fixed Electron version can still be made.

## Going back

A user who wants the Electron app again opens it: nothing the native app does changes its data. On a Mac both apps have the same file name, so there they put the last Electron
version back from its release on GitHub. The trial of the handover checks that the data is as they left it . **What they made in the
native app since then stays there.** There is no copy in that direction. Signed in, what the account syncs is in both.

Until step 22 we can go back as a whole too: the Electron app's code, feed and packages are all still there.
