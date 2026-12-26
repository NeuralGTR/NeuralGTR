# Switching the desktop app from Electron

Every step that takes NeuralGTR Desktop from the Electron app to the native one ([desktop-core.md](desktop-core.md)), in order, with who does it and how it
is undone. **Status (2026-12-26): no step is done.** Steps 7, 8 and 10 are prepared, and off. The Electron app ships, and the native app has no release.

**We** are those who work on the code. **CI** is GitHub Actions. **The owner** alone can do what needs an account, a key, money, a release or a decision.
Nothing in this list is started by the step before it: each waits for the owner's yes where it says so.

## Contents

- [What can't be undone](#what-cant-be-undone)
- [Decisions first](#decisions-first)
- [Before anything is public](#before-anything-is-public)
- [The beta](#the-beta)
- [The switch](#the-switch)
- [After the switch](#after-the-switch)
- [Going back](#going-back)

## What can't be undone

- **A version that was published.** Its number is never used again. The native app refuses an older or equal version, so a bad one is followed by a
  higher number, also when that holds the older code.
- **The keys and the address in a build.** An installed app takes updates only from the feed and the keys it was built with. If the private key is lost
  or the address goes away, those copies must be installed again by hand.
- **What an app already did with a user's data.** So the native app has a data folder of its own, and the handover only reads the Electron app's.

## Decisions first

All are the owner's, and changing one later costs more than taking it now.

| # | Decision | Why it comes first |
| --- | --- | --- |
| 1 | Does the native app stay **NeuralGTR Native**, or does it take the name **NeuralGTR**, and when? | Its name, id, data folder, keychain entry and link address are its own today. A later change of id would need a move of its users' data that isn't built |
| 2 | The address of its update feed | It is fixed in every build |
| 3 | Is it released with the same version and tag as the Electron app, or with its own? | One tag builds what ships together (AGENTS.md, Versions and releases) |
| 4 | How long the beta lasts, and how long the Electron app gets fixes after the switch | Users are told both |
| 5 | Whether the built-in browser's engine comes with it, or later | It has open steps of its own ([roadmap](../project/roadmap.md#next-the-native-desktop-app-see-desktop-coremd)) |

## Before anything is public

| # | Step | Who | How it is undone |
| --- | --- | --- | --- |
| 1 | Every row of [the checklist](desktop-parity.md) matches on macOS, Windows and Linux, or is listed as a gap the owner accepts | We; the owner accepts gaps | Nothing to undo |
| 2 | The trials of the packages and of the handover pass on every system ([Using a package](desktop-core.md#using-a-package)) | The owner allows the push, CI runs them, we fix | Nothing to undo |
| 3 | The handover is on without `NEURALGTR_HANDOVER=1`, in both apps, after a security review | We; the owner says yes | Off again in both, in the next version of each |
| 4 | The Terms of Service, the Privacy Policy and the promises in [direction.md](direction.md) are read against the native app, and changed where it differs | We; the owner says yes to any change | The older text again, with a new `LEGAL_VERSION` |
| 5 | A pair of update keys is made (`release.mjs key`), and a second pair as a spare. Both public keys go into every build. The private ones are kept in two safe places | The owner | Before the first release: make others. After it: sign with the spare, and leave the lost one out of the next version |
| 6 | The private key goes into the repository's secrets as `NGTR_UPDATE_SIGNING_KEY`, the feed's address and the public keys into its variables `NGTR_UPDATE_FEED` and `NGTR_UPDATE_KEYS` | The owner | Delete them; no release can be made then |
| 7 | The server answers the native app's feed. [It is written](desktop-core.md#the-served-feed), not deployed, and says there is none while no release has the native app | We; the owner allows the push, which deploys the website | Revert. While no build has the address, nobody asks for it |
| 8 | The release workflow also builds, signs and gathers the native packages, into the same draft as the Electron app's. [It is written](desktop-core.md#in-a-release), and off until the repository variable `NEURALGTR_NATIVE_RELEASE` is `on`. It goes by one version and tag for both, so another answer to decision 3 changes it | We; the owner sets the variable | Delete the variable |
| 9 | Signing is there: the Mac certificate and the notarization key the Electron app uses, and one for Windows, which [isn't set up yet](desktop.md#signing-on-windows) | The owner | Withdraw a certificate with whoever gave it. What it signed may stop opening |
| 10 | A release is rehearsed with throwaway keys and a feed of its own: built, signed, updated from one version to the next, and drafted. [Without real signing it passed](desktop-core.md#a-rehearsal) on a Mac; the draft and the other systems are open | We and CI; the owner for the real signing | Delete the draft. A tag that was pushed for it isn't used again |

## The beta

| # | Step | Who | How it is undone |
| --- | --- | --- | --- |
| 11 | An Electron release with **Copy to the native app** in it. It must come before the native beta, or its users have nothing to copy with | We prepare it, CI builds it, the owner publishes it | Mark it **Pre-release**: the feed goes back to the one before. Those who have it keep it until the next version |
| 12 | The native app's first beta, as a pre-release, beside the Electron app | We prepare it, CI builds it, the owner publishes it | Delete the release. Its users keep a working copy, and their Electron app was never touched |
| 13 | The website and the docs offer the beta, in every language | We; the owner allows the push | Revert |
| 14 | What users report is fixed, and each fix goes out as the next beta | We; the owner publishes | The next beta |

## The switch

| # | Step | Who | How it is undone |
| --- | --- | --- | --- |
| 15 | The first stable native release. Updates reach its users over seven days | The owner publishes, CI builds and signs | A higher version. The Electron app still works |
| 16 | The website's download page gives the native app, and the Electron one under **Older version** | We; the owner allows the push | Revert |
| 17 | Homebrew's cask, winget, the Linux repositories and the stores have it. New store entries and winget's first request need an account | We prepare them, `release-channels.yml` sends them; the owner for the accounts and stores | Homebrew and the repositories: the older entry again. winget and the stores: a request to them, which takes days |
| 18 | An Electron release that tells its users about the native app and offers the copy. It never installs or deletes anything by itself | We prepare it, the owner publishes it | An Electron release without the message |

## After the switch

| # | Step | Who | How it is undone |
| --- | --- | --- | --- |
| 19 | The Electron app gets security fixes only, until the day that was promised | We; the owner publishes | Work on it goes on |
| 20 | Its last release says that it is the last | We prepare it, the owner publishes it | Another release |
| 21 | Electron leaves the repository: its window, preload, packaging, workflows and docs. What the native app's host runs (`desktop/src/app-host/` and what it uses) and `ngtr` stay | We; the owner says yes | Revert the commit. The last packages stay on GitHub, and so does its feed's answer |
| 22 | The feed goes on answering old Electron copies, so that they find the last version and its message | We | Not turned off while copies still ask |

## Going back

A user who wants the Electron app again opens it: both can be installed at once, and nothing the native app does changes the other's data. The trial of the
handover checks that ([The whole handover](desktop-core.md#the-whole-handover)). **What they made in the native app since then stays there.** There is no
copy in that direction. Signed in, what the account syncs is in both.

Until step 21 we can go back as a whole too: the Electron app's code, feed and packages are all still there.
