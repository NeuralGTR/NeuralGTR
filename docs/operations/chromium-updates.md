# Chromium's security releases

The native app's built-in browser is [an engine on Chromium](../product/desktop-core.md#the-browser-engine). Chrome closes security holes in Chromium about every week, and tells the world which. This page covers how we
learn of such a release, how it gets into the app, and how long that takes.

**Status (2026-12-27):** the script that looks was tried on the real lists, but its workflow never ran on GitHub. The one that writes the pins gave the present ones again, byte for byte. Our build for Macs was made and published once. The whole way was never
gone, as no release of the app has the engine yet.

## Contents

- [Which Chromium we take](#which-chromium-we-take)
- [How we learn of one](#how-we-learn-of-one)
- [The steps](#the-steps)
- [How long it takes](#how-long-it-takes)
- [When it can't wait](#when-it-cant-wait)
- [What is missing](#what-is-missing)

## Which Chromium we take

The CEF project builds Chromium for programs like ours, and we take its **stable** builds for Windows and Linux. For Macs with Apple silicon we [build the same sources ourselves](https://github.com/NeuralGTR/cef-builds), with H.264 and AAC.

A branch is only worth having while Chrome still gives it to its users. CEF builds every second one, and Chrome's **Extended Stable** channel keeps such a branch alive for about eight weeks longer. So the engine moves to the
next branch about every eight weeks, and gets that branch's fixes in between.

**The branch we pin now, 158, is dead.** Chrome gives it to nobody any more, so it gets no fixes. Chrome gives out 156 and 159 (2026-12-27). CEF had 160 as a beta by then. A release with websites on needs a branch that is alive: 160, once CEF has it as
stable.

## How we learn of one

The workflow **Chromium's security releases** (`.github/workflows/chromium-news.yml`) looks twice a day. It reads two public lists, CEF's builds and Chrome's releases, without an account or a secret, and **fails** when somebody has to act. GitHub then
writes to whoever last changed its schedule. The same by hand:

```bash
node app/browser/scripts/chromium-news.mjs
```

| It says | What to do |
| --- | --- |
| `CEF has … for …` | A newer build of our branch is there: go through [the steps](#the-steps) |
| `Chrome gives nobody … any more` | The branch is dead: the steps, with a branch it names that CEF has |
| `… and CEF still hasn't built it` | Chrome has had a fix for over a week and CEF hasn't. Read what Chrome says it closes, and decide [whether to wait](#when-it-cant-wait) |
| `The lists couldn't be read` | Run it again. If it stays so, a list has changed its form |

It goes on failing until the new pins are on `main`. GitHub stops schedules in a public repository after 60 days without a commit, so the weekly update check runs the script too.

## The steps

1. **Build ours for the Mac.** In [cef-builds](https://github.com/NeuralGTR/cef-builds), write the version into `VERSION` as CEF names it, and start **Build**. A new branch can need another Xcode. Try the archive, then start **Publish** with that run's number.
2. **Write the new pins.** The script reads every archive once, over 1 GB, and compares CEF's with the checksums in its list. The pins are the SHA-256 of what it read.

   ```bash
   node app/browser/scripts/chromium-pin.mjs <version, as CEF names it>
   ```

3. **On a new branch, take the `cef` crate made for it,** in `app/browser/Cargo.toml`. Within a branch the crate can stay when it builds and the tests pass. That wasn't tried yet.
4. **Try it.** The engine's own tests, the host's browser tools on it, its pages in the app's window, and the proof that a website reaches nothing: the job **Browser engine** in CI on macOS, and `browser-engine.yml` on Windows and
   Linux. A new branch can bring new abilities for pages, so read what Chrome says is new, and look at [what the engine refuses](security.md#websites-in-the-native-app).
5. **Release the app** with the next PATCH version ([In a release](../product/desktop-core.md#in-a-release)). The pins are compiled in, so an app never takes another Chromium than the one it was released with. The owner publishes.

An installed app asks for a new version ten seconds after its start and every four hours, and installs it when it is restarted. A release with a security fix has to be for everybody at once, not over seven days.

## How long it takes

From the runs of November and December 2026. Only the build of ours was measured; what comes after it is an estimate.

| Part | At best | Why |
| --- | --- | --- |
| Chrome's release to CEF's build | 2 days, up to 10 | Not in our hands |
| Until we know | Up to 12 hours | The workflow looks twice a day |
| Our build for the Mac | 17 hours | Measured: 17 h 14 min, in four parts on GitHub's free machines |
| Pins, tests, the app's packages | 3 hours | An estimate |
| Until the owner publishes | | Somebody has to be there |
| Until a running app knows | 5 hours | The website reads the releases every hour, the app asks every four |

So at best **two days after CEF's build, and four after Chrome's release**. More often it will be a week, and up to twelve days. Chrome's own users have it within days. In between, holes that everybody can read about are open in our
browser.

**What would make it shorter:**

| Way | Saves | Costs |
| --- | --- | --- |
| Keep a finished build's tree and compile only what changed | Perhaps most of the 17 hours on the same branch. Not tried | Nothing |
| Start our build by itself when CEF has a new one | Up to a day of waiting for somebody | A token that may start it |
| A larger Mac at GitHub (`xcode-27-xlarge`) | About 7 hours, an estimate | $0.102 a minute, so about $60 a build, and a paid plan with a spending limit ([prices](https://docs.github.com/en/billing/reference/actions-runner-pricing), 2026-12-26) |
| CEF's own build for the Mac too | All 17 hours | No MP4 videos on Macs |

## When it can't wait

When a hole is already being used against people:

- **Take CEF's own build for the Mac too,** and give H.264 back with the next release. That is about a day from CEF's build to the release:

  ```bash
  node app/browser/scripts/chromium-pin.mjs <version> --cef
  ```

- **When CEF has no build yet,** a release with websites switched off for that system (`WEBSITES` in the app) closes the way in. The user's own servers and the project's pages go on working. Nothing can switch websites off in an app that is installed.

## What is missing

- **A release for everybody at once.** `app/packaging/draft.mjs` always signs a rollout of seven days into the update answer. It needs a way to say none.
- **A living branch,** as said above.
- **The way as a whole,** from a new version of CEF to an installed app that has it. The move to 160 is the first chance to go through it.
