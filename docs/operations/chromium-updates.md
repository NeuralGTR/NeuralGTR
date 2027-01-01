# Chromium's security releases

The native app's built-in browser is [an engine on Chromium](../product/desktop-core.md#the-browser-engine). Chrome closes security holes in Chromium about every week, and tells the world which. This page covers how we
learn of such a release, how it gets into the app, and how long that takes.

**Status (2026-12-27):** the script that looks was tried on the real lists (again with a beta pinned, 2026-12-29), but its workflow never ran on GitHub. The one that writes the pins gave the present ones again, byte for byte. Our build for Macs with Apple silicon was made and published once; those for the other systems were never started. The whole way was never
gone, as no release of the app has the engine yet.

## Contents

- [Which Chromium we take](#which-chromium-we-take)
- [How we learn of one](#how-we-learn-of-one)
- [The steps](#the-steps)
- [How long it takes](#how-long-it-takes)
- [When it can't wait](#when-it-cant-wait)
- [What is missing](#what-is-missing)

## Which Chromium we take

The CEF project builds Chromium for programs like ours, and we take its **stable** builds, with one exception today (below). They play no MP4 videos, so we [build the same sources ourselves](https://github.com/NeuralGTR/cef-builds), so that the system's own decoders play H.264 and AAC, for every system
([decision](../project/decisions.md#2026-12-27-the-switch-from-electron-begins)). HEVC plays where the system has a decoder, on all of them: Chromium has none of its own, and none is added.

A branch is only worth having while Chrome still gives it to its users. CEF builds every second one, and Chrome's **Extended Stable** channel keeps such a branch alive for about eight weeks longer. So the engine moves to the
next branch about every eight weeks, and gets that branch's fixes in between.

**The branch we pin now is 160, as a beta** (CEF's 160.1.0, since 2026-12-29), until its stable build is there. The one before, 158, is dead: Chrome gives it to nobody any more, so it gets no fixes, and the beta has newer ones. A beta gets fixes with each new beta only,
so **160's stable build replaces it as soon as CEF has it**, about 2027-01-08 to 2027-01-13, without waiting for the weekly check ([decision](../project/decisions.md#2026-12-29-the-built-in-browser-starts-on-a-beta-of-chromium)). `"beta": true` in
`app/browser/chromium.json` says that a beta is pinned, and goes with it. Each system takes CEF's build or our own of the same version, by its line in `app/browser/chromium.json`; only ours plays MP4. Of 160's beta every system has ours but Macs with Intel, which have CEF's until ours for them passed its trial.

- Chrome's [schedule](https://chromiumdash.appspot.com/schedule) has it as stable on 2027-01-05, and CEF had it as a beta. CEF gives no day for its stable build. For 156 and 158 the first came two and three days after Chrome's date, and was still
  a beta's version; the first of a stable Chrome came after three and eight days. The `cef` crate followed within one or two. So: CEF's build
  between 2027-01-08 and 2027-01-13, and the crate by 2027-01-15. That is an estimate.
- It lives longest: CEF counts it as Extended and as LTS, with a last refresh on 2027-09-01. For about its first eight weeks it gets all fixes, and after that only those that aren't about one system.
- **Tried as a beta** (2026-12-27, CEF's 160.1.0+chromium-160.0.8195.19, macOS on Apple silicon): the engine's tests, the host's on it, a person's steps in the app's window and the proof for websites all pass. The `cef` crate made for 158 runs with 160's files, so nothing has to wait for the new one.
  On **Linux on x64** (2026-12-29, our own build of the same beta, in CI on a branch of its own) all passed too, with MP4 videos and the proof for extensions, and with 158's crate. On **Windows on x64** (2026-12-29) and on **Linux on ARM**, **Macs with Apple silicon** and **Windows on ARM** (2026-12-30) our own builds passed their trials too, MP4 videos and the proof of websites included.
  **CEF's own build on all six systems** (2026-12-29, in CI): everything passed, on Macs with Intel in a later full run only, as two of the engine's tests had run out of time there.
- **What is left for the day it is stable:** the pins, the crate when it is there, CI on every system.
- **What is new for pages in 159 and 160** was looked at beside [what the engine refuses](security.md#websites-in-the-native-app) (2026-12-28, Chrome's own lists for both, tried on 158 where it is there):

  | New | In the engine |
  | --- | --- |
  | More of WebTransport: datagrams, figures, keys | No connection opens, as QUIC is off and the proxy carries none |
  | Frames of other sites in a page that is loaded ahead | Nothing of such a page runs here: Chromium fetches its text through the proxy and throws the page away. A test has the header that switches this on, and fails when a new Chromium keeps it |
  | Chromium's own buttons for the camera, the microphone and the place, now as icons too | A press on one gives nothing and asks nobody. A test presses each |
  | Times in what speech recognition gives | [Isn't there](../product/desktop-core.md#the-browser-engine) |
  | One more setting of the Prompt API | There is no model, and none is fetched |
  | A larger write to Bluetooth devices | Not tried. A page gets a device only when the user picks it from a list, and the engine shows none |

  The rest is about styles, text and the browser's own window.
- **156 isn't worth the way.** [CEF's page](https://chromiumembedded.github.io/cef/branches_and_building) names 2027-01-04 for its last refresh, and our own build takes a day. Tried on macOS with CEF's build (156.0.8078.149): the engine builds without a changed line and the
  proof passes, but three of its tests fail. Chromium asks somebody by itself there, and finding words doesn't get to the second place.

## How we learn of one

The workflow **Chromium's security releases** (`.github/workflows/chromium-news.yml`) reads two public lists, CEF's builds and Chrome's releases, without an account or a secret, and **fails** when somebody has to act. It runs once a day.
GitHub writes to whoever last changed its schedule. The weekly update check runs the script too:

```bash
node app/browser/scripts/chromium-news.mjs
```

| It says | What to do |
| --- | --- |
| `CEF has … for …` | A newer build of our branch is there: go through [the steps](#the-steps) |
| `Chrome gives nobody … any more` | The branch is dead: the steps, with a branch it names that CEF has |
| `… and CEF still hasn't built it` | Chrome has had a fix for over a week and CEF hasn't. Read what Chrome says it closes, and decide [whether to wait](#when-it-cant-wait) |
| `CEF has … as stable for every system … It replaces the beta` | The stable build is there: the steps, right away |
| `The lists couldn't be read` | Run it again. If it stays so, a list has changed its form |

**While a beta is pinned** every run says so, also one that passes: its first line has **a BETA**, and GitHub shows a warning above the log. It fails as soon as CEF has the stable build for every system or a newer beta for one, and when Chrome has given the branch
to everybody for a week and CEF still has no stable build. `chromium.json` can't pin a beta quietly: the script refuses one that isn't marked.

It goes on failing until the new pins are on `main`. GitHub stops schedules in a public repository after 60 days without a commit, so the weekly update check goes on running the script.

## The steps

1. **Build ours.** In [cef-builds](https://github.com/NeuralGTR/cef-builds), write the version into `VERSION` as CEF names it, and start **Build** once for each system; they run beside each other. A new branch can need another Xcode or Windows SDK. Try
   each archive, then start **Publish** with its system and that run's number, on the branch whose `VERSION` it was built with. Write 1 into `REVISION` for a new version. When the same version is built again with other changes of ours, count it up:
   those files get a release of their own, `<version>-2`, whose address and SHA-256 go into `chromium.json` by hand.
2. **Write the new pins.** The script reads every archive once, over 1 GB, and compares CEF's with the checksums in its list. The pins are the SHA-256 of what it read.

   ```bash
   node app/browser/scripts/chromium-pin.mjs <version, as CEF names it>
   ```

   A beta is taken only with `--beta`, which also marks it. A system keeps the kind of build it has. The first time that ours are there for all, add `--ours`, and for single systems name them, as in `--ours=win32-arm64,darwin-x64`.

3. **On a new branch, take the `cef` crate made for it,** in `app/browser/Cargo.toml`. Within a branch the crate can stay when it builds and the tests pass. It asks CEF for the interface it was made for, which newer ones still have: 158's crate passed all tests with 160.
   While the crate is made for an older one than the pinned, `crate` in `chromium.json` has that one's archives, with their SHA-256. Take `crate` out when both are the same again. The build stops when an archive is missing there.
4. **Try it.** The engine's own tests, the host's browser tools on it, its pages in the app's window, and the proof that a website reaches nothing: the job **Browser engine** in CI on macOS, and `browser-engine.yml` on Windows,
   Linux and Macs with Intel. A new branch can bring new abilities for pages, so read what Chrome says is new, and look at [what the engine refuses](security.md#websites-in-the-native-app).
5. **Release the app,** as the engine [is in its packages](../product/desktop-core.md#the-engine-in-the-package): with the next PATCH version ([In a release](../product/desktop-core.md#in-a-release)). An app never takes another Chromium than the one it was released with, and nothing brings a new one but a new version of the app, on every system at once. So a release for Chromium's sake is a whole one, with whatever else is on `main`: keep `main` fit to be
   released. Everybody loads all of it again, about 240 to 280 MB on a Mac. The owner publishes.

An installed app asks for a new version ten seconds after its start and every four hours, and installs it when it is restarted. A release with a security fix has to be for everybody at once, not over seven days: write its version into
`app/packaging/rollout.json` with a 0 before it is tagged ([In a release](../product/desktop-core.md#in-a-release)).

## How long it takes

From the runs of November and December 2026. Our builds were measured, but for Macs with Intel; all else is an estimate.

| Part | At best | Why |
| --- | --- | --- |
| Chrome's release to CEF's build | 2 days, up to 10 | Not in our hands |
| Until we know | Up to a day | With the daily schedule. Until then up to a week |
| Our builds | About 20 hours | As long as the slowest, which is Macs with Intel (below) |
| Pins, tests, the app's packages | 3 hours | |
| Until the owner publishes | | Somebody has to be there |
| Until a running app knows | 5 hours | The website reads the releases every hour, the app asks every four |

Each of our builds is a chain of jobs of under six hours on GitHub's free machines:

| For | Hours | Where the number is from |
| --- | --- | --- |
| Macs with Apple silicon | 15 | Measured with 160: 14 h 33 min, in three parts, without the waiting for a Mac. 158 took 17 h 14 min |
| Macs with Intel | 16 to 21 | An estimate: with 160 three parts took 15 h 34 min, and a fourth was needed |
| Linux on x64 | 7 | Measured with 160: 6 h 42 min, in two parts |
| Linux on ARM | 15 | Measured with 160: 14 h 44 min, in six parts |
| Windows on x64 | 15 | Measured with 160: 14 h 20 min, in three parts |
| Windows on ARM | 15 | Measured with 160: 15 h, in three parts, without one of 2 hours that failed and was done again |

What is for ARM on Linux and Windows is built on x64, as Google gives out no compiler for those machines. Windows is built on Windows: elsewhere it would take Microsoft's files, which we may not give out. A part that fails can be gone on from.

So at best **one to two days after CEF's build, and three to four after Chrome's release**, as every system gets the same version of the app. More often it will be over a week, and up to two. Chrome's own users have it within days. In between, holes that everybody can read about are open in our
browser.

**What would make it shorter:**

| Way | Saves | Costs |
| --- | --- | --- |
| Keep a finished build's tree and compile only what changed | Perhaps most of the hours on the same branch. Not tried | Nothing |
| CEF's own build for Macs with Intel first, ours with the next release | A few hours | MP4 videos don't play there in between |
| Start our build by itself when CEF has a new one | Up to a day of waiting for somebody | A token that may start it |
| A larger Mac at GitHub (`xcode-27-xlarge`) | About 7 hours, an estimate | $0.102 a minute, so about $60 a build, and a paid plan with a spending limit ([prices](https://docs.github.com/en/billing/reference/actions-runner-pricing), 2026-12-26) |
| CEF's own builds everywhere | All of the hours | No MP4 videos |

## When it can't wait

When a hole is already being used against people:

- **Take CEF's own builds for every system,** and give H.264 back with the next release. That is about a day from CEF's build to the release:

  ```bash
  node app/browser/scripts/chromium-pin.mjs <version> --cef
  ```

- **When CEF has no build yet,** a release with websites switched off for that system (`WEBSITES` in the app) closes the way in. The user's own servers and the project's pages go on working. Nothing can switch websites off in an app that is installed.

## What is missing

- **The stable build of 160,** as said above.
- **The way as a whole,** from a new version of CEF to an installed app that has it. The move to 160 is the first chance to go through it.
