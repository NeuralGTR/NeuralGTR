# Roadmap

What's done, what's next, and what is worth checking later.

**The GTR models are archived (2026-11-30, [decision](decisions.md#2026-11-30-the-gtr-models-are-archived)).** Their
sections are kept as a record at the end, under [Archived: the GTR models](#archived-the-gtr-models), and are not planned
work. Model versions: [model-versions.md](../models/model-versions.md) (archived).

## Contents
- [Done: the app's foundations](#done-the-apps-foundations)
- [Next: launch, local first and free](#next-launch-local-first-and-free-see-directionmd)
- [Next: bring your own model](#next-bring-your-own-model-see-directionmd)
- [Next: chats](#next-chats-see-webmd)
- [Next: NeuralGTR Code](#next-neuralgtr-code-see-desktopmd)
- [Next: the desktop app in Rust](#next-the-desktop-app-in-rust-see-desktop-coremd)
- [To check later](#to-check-later-not-scheduled)
- [Archived: the GTR models](#archived-the-gtr-models)

## Done: the app's foundations
Built while the GTR models were the focus, and still the base of the app.
- [x] Web chat UI (`web/`, Next.js + TypeScript) over the OpenAI-compatible API
- [x] Web UI file attachments (text, code, PDF, folders; long ones by matching excerpts) and images (vision projector)
- [x] Web search: self-hosted SearXNG + our own search layer with cited sources (docs/product/search.md)
- [x] Automatic search (the model decides when to search) and model-written chat names
- [x] Think toggle, in-browser Python code tool, memory across chats, local Whisper voice input
- [x] Several model servers in one picker; projects; message versions; live HTML/SVG/Mermaid preview
- [x] Advanced memory: add / update / forget with guards, relevance-ranked recall, pinning, project scope, earlier-chat lookup (docs/product/memory.md)
- [x] Account sync: chats, projects, memories and settings, encrypted per user ([sync.md](../product/sync.md));
      memories in the account or only on each device, as chosen (2026-12-19, [sync.md](../product/sync.md#memories))
- [x] Projects as workspaces (2026-12-11): a page per project (chats, files, instructions, project memory), linked to a
      Code folder on each computer so Code turns get the project's instructions and memories and its chats see recent
      Code work; a redesigned share dialog ([web.md](../product/web.md#projects))
  - [x] Shared projects with other accounts, on for everyone since 2026-12-18 ([sharing.md](../product/sharing.md#shared-projects))
  - [x] The project's context in `ngtr` and automations (2026-12-12): the window hands it to the agent host, which keeps
        it for automations and for `ngtr` in the same folder ([web.md](../product/web.md#projects))
- [x] Sync at once (2026-12-09): other devices hear of a change through `/api/sync/events` and pull it straight away;
      the theme and Code's settings sync too, and a search engine can be kept in the account for every device
      ([sync.md](../product/sync.md#how-it-syncs), [search.md](../product/search.md#search-backends))
- [x] Deep research mode; hands-free voice mode (local Whisper + in-browser Kokoro voice)
- [x] Share links, export of a shared chat, live group chats ([sharing.md](../product/sharing.md))
- [x] CI on GitHub Actions (ruff lint/format, pytest, web lint + build)
- [x] Branch protection on `main` (required CI checks, no force-push or deletion)

## Next: launch, local first and free (see direction.md)
The 2026-11-29 direction: the desktop app is the main product, a local model is the default, everything works
without an account, and the app is free.
- [x] Owner: the code is AGPL-3.0 ([decisions.md](decisions.md#2026-11-29-the-code-is-agpl-30))
- [x] Welcome, README and banner describe every model and local models, not GTR by default
- [x] A website at `/` (what NeuralGTR is, download, privacy, questions); the browser app moved to `/app`, Code to
      `/app/code` ([web.md](../product/web.md#website), [decisions.md](decisions.md#2026-11-29-the-website-at--the-app-at-app))
- [x] The website redesigned for local-model and privacy-minded users and teams: every product, local models in
      three steps, where each chat goes, teams; pictures drawn in code, hand-drawn people and a rounded look of its own
      ([web.md](../product/web.md#website))
- [x] The website open to search engines and AI crawlers: robots.txt that welcomes AI crawlers, llms.txt and
      llms-full.txt, a title, description and canonical link per page, Organization, WebSite, SoftwareApplication and
      FAQPage structured data (2026-11-30, [web.md](../product/web.md#search-engines-and-ai-crawlers))
- [x] A contact page (`/contact`: email per topic, security and bugs on GitHub) and the social accounts in the
      footer ([web.md](../product/web.md#website))
- [x] A sitemap and pages that can become search sitelinks: `/sitemap.xml` from one list of pages, its own page for
      local models, the download and Code on your phone, breadcrumbs and navigation structured data on every page
      (2026-11-30, [web.md](../product/web.md#sitemap-and-sitelinks))
- [x] Verify neuralgtr.com in Google Search Console and Bing Webmaster Tools and submit the sitemaps (2026-12-01; DNS records, website and docs sitemaps)
- [x] A public changelog at `/changelog` from the repository's GitHub Releases: each release on its own page with its
      own share picture and structured data, RSS and Atom feeds, in the sitemap ([web.md](../product/web.md#changelog))
- [x] A docs site for users at docs.neuralgtr.com: 21 pages written from the internal docs, search, per-page metadata,
      TechArticle and breadcrumb structured data, its own sitemap, robots.txt and llms.txt, stale-page checks, and a
      **Docs** section in the admin console to edit, publish and unpublish pages (2026-11-30,
      [docs-site.md](../product/docs-site.md))
- [x] Point `docs.neuralgtr.com` at the web app and add the domain to the host (2026-12-07) (owner,
      [docs-site.md](../product/docs-site.md#serving)) ([#1](https://github.com/NeuralGTR/NeuralGTR/issues/1))
- [x] The admin console as an app of its own on `admin.neuralgtr.com`: the same process picks it by host name, with
      its own layout (grouped sidebar, account menu, breadcrumbs) (2026-12-08,
      [services.md](../operations/services.md#one-process-several-hosts), [admin.md](../product/admin.md))
- [x] First-party usage statistics for the website, docs and app: visits, sources and campaigns, countries and cities,
      devices, app events, web vitals, a live count, in the console's **Analytics** section; on by default, off with one
      switch that deletes what was counted (2026-12-08, [analytics.md](../product/analytics.md)); installed copies of the
      desktop app and their versions, counted without an id, in **App installs** (2026-12-10)
- [x] Point `admin.neuralgtr.com` at the web app and turn on Cloudflare's visitor location headers (2026-12-08,
      [hosting.md](../operations/hosting.md#the-admin-host))
- [x] Local first in the app: a running local model leads the picker and is the default for new chats
      ([web.md](../product/web.md#model-picker))
- [x] Local models that fit the computer: its memory and GPU read in the desktop app, recommended models at the right
      size, a Hugging Face GGUF search with the size picked automatically, downloads with progress and cancel, a
      warning (never a block) when a model won't fit, and the running models in the header with Stop
      ([desktop.md](../product/local-models.md))
- [x] Settings reorganized: grouped menu, titled cards with the most used settings first, Models in three tabs, provider
      and maker logos in their brand colours
- [ ] Each product's own UI (web app, desktop, extension, phone page) reworked for privacy-minded users and teams ([#16](https://github.com/NeuralGTR/NeuralGTR/issues/16))
- [x] Publish the desktop builds as GitHub Releases and set `DOWNLOAD_URL` in `web/src/lib/site.ts` (the website and
      the Code page link to the latest release); 0.1.0 published 2026-12-07 with every package, `ngtr` on npm and the
      Homebrew tap ([#2](https://github.com/NeuralGTR/NeuralGTR/issues/2))
- [x] **Separate Mac downloads for Apple silicon and Intel** (2026-12-09): a disk image and an update zip for each
      processor instead of one universal app, so every Mac download and update is about half the size; the download
      button picks the visitor's, and universal installs move to theirs at the next update
      ([desktop.md](../product/desktop.md#builds)) ([#72](https://github.com/NeuralGTR/NeuralGTR/issues/72))
- [x] **Installs and updates the way large apps do them** (2026-12-09): a version tag builds, signs and drafts the
      release in CI, and publishing it updates npm, the Homebrew tap and winget; Windows downloads only what changed;
      the `.deb` and `.rpm` add a signed apt/dnf repository; the AppImage replaces itself; updates roll out over a week
      ([desktop.md](../product/desktop.md#publishing-a-release)). Left for the owner:
  - [x] Make the Linux repositories' signing key, the Homebrew tap's deploy key and npm's trusted publishing (2026-12-09)
  - [x] Set the Mac signing secrets for CI (2026-12-10)
  - [x] Submit the first winget version by hand (2026-12-10; in winget since 0.7.1, 2027-01-01)
- [x] **Version and updates in Settings** (2026-12-15): **Settings → About** shows the version, whether the desktop
      app is up to date, a download in progress, **Check now** and **Restart to update**; **Help → About NeuralGTR** on
      Windows and Linux opens it ([desktop.md](../product/desktop.md#updates))
- [x] **What's new after an update** (2026-12-19): the first launch on a new version shows the notes of every release
      since the one that ran before, once, in a dialog ([desktop.md](../product/desktop.md#whats-new-after-an-update))
  - [x] Add `WINGET_TOKEN` (2026-12-10)
  - [ ] Sign the Windows packages with Azure Artifact Signing once it is affordable (desktop.md#signing-on-windows)
- [x] The download page shows how to install `ngtr` (npm, Homebrew), what it needs and how to update it, and the
      Homebrew cask for the Mac app (2026-12-19) ([#103](https://github.com/NeuralGTR/NeuralGTR/issues/103))
- [ ] Publish the browser extension in the Chrome Web Store and set `EXTENSION_URL` in `web/src/lib/site.ts` (the
      model then gives its link when it recommends it) ([#4](https://github.com/NeuralGTR/NeuralGTR/issues/4))
- [ ] Publish the Flatpak, Snap and AUR packages on Flathub, the Snap Store and the AUR (built and checked by
      `app/packaging/` and the **Native app builds** workflow; publishing needs the project's accounts there,
      [desktop.md](../product/desktop.md#builds)) ([#5](https://github.com/NeuralGTR/NeuralGTR/issues/5))
- [x] The model knows every NeuralGTR product: it answers, then recommends the one that would do the task (the
      extension for websites, the desktop app for the computer, Code for projects), and uses what is connected
      (2026-12-07, [web.md](../product/web.md#neuralgtr-products))
- [x] A desktop chat's task continues in a new Code session with its context: the chat's menu or the model's
      `continue_in_code` (2026-12-07, [web.md](../product/web.md#continue-in-code))
- [ ] Every chat feature in `ngtr` too (one workspace across every product, owner 2026-12-07; [code.md](../product/code.md#what-ngtr-has))
  - [x] The model knows it runs in `ngtr`, for chats and Code alike, from one description of each product (2026-12-19,
        [web.md](../product/web.md#model-identity))
  - [x] This computer's local models in `ngtr`'s own chats and Code, without `ngtr models add` (2026-12-19,
        [code.md](../product/code.md#local-models-in-ngtr))
  - [ ] The account's memory, synced chats and chat settings in `ngtr chat` ([#104](https://github.com/NeuralGTR/NeuralGTR/issues/104))
  - [ ] Connectors, MCP servers and skills in `ngtr chat` ([#105](https://github.com/NeuralGTR/NeuralGTR/issues/105))
- [x] Hand a task between `ngtr` and the other products with its context (owner, 2026-12-11: `ngtr` and the browser
      app, the extension and the phone, not the desktop app) ([#15](https://github.com/NeuralGTR/NeuralGTR/issues/15))
  - [x] A browser chat or the extension's side-panel chat continued in `ngtr`: **Continue in Code** gives
        `ngtr --from-chat <code>`, a hand-off kept in the account for 10 minutes and taken once (2026-12-11,
        [web.md](../product/web.md#continue-in-code))
  - [x] `ngtr`'s sessions in the account, listed in a browser's Code page and on the phone (2026-12-11,
        [sync.md](../product/sync.md#code-sessions))
  - [x] `ngtr`'s sessions followed, answered and continued from a phone or browser paired with `/phone`, over the
        relay (2026-12-11, [remote.md](../product/remote.md#from-ngtr))
  - [x] Pairing with `ngtr` through the account: **Continue on …** from its synced sessions, asked about in the terminal
        (2026-12-12, [remote.md](../product/remote.md#from-ngtr))
  - [x] `/share` in `ngtr`: the session it is working in as a read-only link, `/share off` ends it (2026-12-12,
        [desktop.md](../product/code.md#ngtr))
- [x] Owner: a signed and notarized macOS build (2026-12-07): Developer ID signing, notarized with `APPLE_KEYCHAIN_PROFILE`
      (or an App Store Connect API key), so the download opens without warnings ([desktop.md](../product/desktop.md#builds)) ([#3](https://github.com/NeuralGTR/NeuralGTR/issues/3))
- [ ] ~~Owner: GitHub Sponsors once the repository is public; then add `.github/FUNDING.yml` so the repo shows **Sponsor**~~ dropped (2026-12-11): payouts need a Stripe account, which needs a registered business; the Donate dialog stays the way to give ([decisions.md](decisions.md#2026-12-11-no-github-sponsors)) ([#6](https://github.com/NeuralGTR/NeuralGTR/issues/6))
- [x] **Bundle llama-server** in the desktop app on every platform (2026-12-07): llama.cpp's own release build (Metal on
      macOS, Vulkan with a CPU fallback on Windows and Linux), pinned by SHA-256, so local models need nothing installed
      ([desktop.md](../product/local-models.md#the-bundled-llama-server)) ([#7](https://github.com/NeuralGTR/NeuralGTR/issues/7))
- [x] **First run sets up a local model** (2026-12-07): **On this computer** in the first-run question gets the best
      model that fits this computer and starts it in one click, with its progress, then opens the chat with it; no account,
      no settings ([desktop.md](../product/desktop.md#first-run)) ([#8](https://github.com/NeuralGTR/NeuralGTR/issues/8))
- [x] **The first start is a setup screen** (2026-12-31): how the app looks, an account or none with what each means and what may be
      saved, then where chats run ([desktop.md](../product/desktop.md#first-run))
- [x] **Local models load when asked for and unload when idle** (2026-12-10): a chat or Code session that picks a
      downloaded model starts it, an idle model stops after a time the user sets, and several can run at once, an older
      one stopping when memory runs short; **Start** and **Stop** stay for doing it by hand
      ([desktop.md](../product/local-models.md#loading-and-unloading)) ([#9](https://github.com/NeuralGTR/NeuralGTR/issues/9))
- [x] **MLX on Apple silicon** (2026-12-10): a second engine for local models on Macs, with MLX models in the Hugging
      Face search; installed when the first one is downloaded and updated with the app. The user picks it: measured, GGUF
      with speculative decoding is as fast or faster ([desktop.md](../product/local-models.md#the-mlx-engine)) ([#10](https://github.com/NeuralGTR/NeuralGTR/issues/10))
- [x] **Speculative decoding for local models** (2026-12-10): a small draft model, or the model's own MTP layers
      (as `scripts/serve/gguf.sh` already does), picked automatically where it helps and switchable per model
      ([desktop.md](../product/local-models.md#faster-replies)) ([#11](https://github.com/NeuralGTR/NeuralGTR/issues/11))
- [x] **Newer recommended models, sized right** (2026-12-10): Qwen3.5 to Qwen4, Gemma 4 and gpt-oss, each with the memory
      it needs; the context and GPU layers follow the computer's memory instead of one fixed size
      ([desktop.md](../product/local-models.md#context-and-memory))
  - [ ] Score the recommended models larger than 4B on the app scoreboard, on computers that can run them
        ([scoreboard.md](../product/scoreboard.md#local-models))
- [x] **Models Ollama and LM Studio already have** (2026-12-10), used in place with no second download
      ([desktop.md](../product/local-models.md#models-you-already-have))
- [x] **A local API for other apps** (2026-12-11): off by default; turned on, the local models answer OpenAI-compatible
      (`/v1/chat/completions`, `/v1/completions`, `/v1/responses`) and Anthropic-style (`/v1/messages`) requests on
      127.0.0.1 with a key the app shows, kept in the keychain; a model loads when a request names it, and the section
      gives the two blocks to paste into a tool. Loopback host only, web pages only when listed
      ([desktop.md](../product/local-models.md#a-local-api-for-other-apps)) ([#12](https://github.com/NeuralGTR/NeuralGTR/issues/12))
  - [x] Embeddings and Anthropic-style requests for MLX models (2026-12-11): `/v1/embeddings` from embedding models
        (llama-server with `--embeddings`, kept out of the chat picker), and `/v1/messages` for MLX models translated in
        the gateway ([desktop.md](../product/local-models.md#a-local-api-for-other-apps)) ([#83](https://github.com/NeuralGTR/NeuralGTR/issues/83))
  - [x] Speech and transcription (2026-12-22): models that speak or transcribe, on the bundled llama-server on every
        system, with **Try it** in Settings and a switch to use them for the app's own voice features
        ([local-models.md](../product/local-models.md#speech-transcription-and-decisions)) ([#85](https://github.com/NeuralGTR/NeuralGTR/issues/85))
- [ ] **More from local models** (2026-12-18): what the best local-model runners do that the app doesn't yet
  - [x] Other coding tools set up to use a local model in one step (2026-12-18): `ngtr launch <tool>` starts Claude Code,
        Codex, opencode, Aider, Qwen Code or any command on a local model through the local API, without touching their
        settings ([local-models.md](../product/local-models.md#starting-a-coding-tool-on-your-local-models)) ([#92](https://github.com/NeuralGTR/NeuralGTR/issues/92))
  - [x] Import Safetensors weights and quantize them to GGUF on this computer (2026-12-18): `ngtr models import` and
        **Settings → Models → On this computer → Import Safetensors weights**
        ([local-models.md](../product/local-models.md#importing-safetensors-weights)) ([#93](https://github.com/NeuralGTR/NeuralGTR/issues/93))
  - [x] Local models that read images (2026-12-22): the model's image encoder downloaded with it, or later with **Get image
        input** ([local-models.md](../product/local-models.md#images))
  - [x] Decision models (2026-12-22): yes or no, labels and scores with probabilities, in Settings and at `/v1/systemone`
        ([local-models.md](../product/local-models.md#speech-transcription-and-decisions))
  - [x] Your own model: a base, a system prompt, settings and a LoRA adapter, listed by its own name
        (2026-12-22) ([local-models.md](../product/local-models.md#your-own-models)) ([#94](https://github.com/NeuralGTR/NeuralGTR/issues/94))
  - [x] Local models on a server without the desktop app (2026-12-18): `ngtr models serve`, a systemd unit and a Docker
        image, the app's own code behind them; loopback unless told otherwise, always the key
        ([local-models.md](../product/local-models.md#running-on-a-server)) ([#95](https://github.com/NeuralGTR/NeuralGTR/issues/95))
  - [x] Optional CUDA and ROCm engines for faster NVIDIA and AMD GPUs, Vulkan staying the default (2026-12-18): pinned
        builds offered when they would help, checked with `--list-devices`, falling back to Vulkan; still to be tried on
        a real NVIDIA and AMD GPU ([local-models.md](../product/local-models.md#faster-gpu-engines)) ([#96](https://github.com/NeuralGTR/NeuralGTR/issues/96))
  - [x] The best setup for this computer in one click (2026-12-20): **Set it up** gets the faster GPU engine, the model
        at the right size, starts it and checks its speed; the recommended list is served by the website and checked
        daily, and a better model that fits is offered once, in a notification and on the page
        ([local-models.md](../product/local-models.md#best-setup-for-this-computer))
  - [x] MLX conversations kept on disk, off by default (2026-12-22)
        ([local-models.md](../product/local-models.md#conversations-remembered-on-disk))
  - [x] More tools in `ngtr launch` (2026-12-22): Copilot CLI, Droid, Kimi Code, Pi, oh-my-pi, Poolside, OpenClaw (one
        task), DeepSeek Harness and VS Code, a picker, and **Use your models in other apps** in the desktop app
        ([local-models.md](../product/local-models.md#starting-a-coding-tool-on-your-local-models))
  - [x] Local models in VS Code's own Chat, through our extension (2026-12-22)
        ([vscode.md](../product/vscode.md#local-models-in-vs-codes-chat))
  - [x] A context length for every local model, Automatic by default (2026-12-20)
        ([local-models.md](../product/local-models.md#context-and-memory))
  - [x] A models folder of your choice, for example on another disk (2026-12-20)
        ([local-models.md](../product/local-models.md#the-models-folder))
- [x] **Keep the computer awake while NeuralGTR works** (2026-12-20): a Code task or a local model loading, answering or
      downloading keeps the system (or the screen too) awake, by choice in Settings → General
      ([desktop.md](../product/desktop.md#keeping-the-computer-awake))
- [x] **The account is part of Settings** (2026-12-10): one place instead of a page of its own; `/account` opens it there
      ([accounts.md](../product/accounts.md#in-settings))
- [x] **Local models from your other devices: Local Anywhere** (2026-12-10): a phone or any browser uses the models on the
      user's computer, encrypted end to end over the phone relay; off by default
      ([local-anywhere.md](../product/local-anywhere.md)) ([#13](https://github.com/NeuralGTR/NeuralGTR/issues/13))
  - [x] Released in desktop 0.2.0 (2026-12-10), and the website says so ([#73](https://github.com/NeuralGTR/NeuralGTR/issues/73))
  - [x] The desktop app and `ngtr` as the other device, and joining any device by pasting the computer's link (2026-12-11,
        [local-anywhere.md](../product/local-anywhere.md#on-the-other-device))
  - [x] The browser extension's side panel as the other device (2026-12-11,
        [browser-extension.md](../product/browser-extension.md#the-side-panel-chat))
  - [ ] A server without a window as the computer (on `ngtr serve`, there since 2026-12-22,
        [#62](https://github.com/NeuralGTR/NeuralGTR/issues/62); it approves a device with a code in its terminal)
        ([limits](../product/local-anywhere.md#limits)) ([#74](https://github.com/NeuralGTR/NeuralGTR/issues/74))
  - [x] Sharing the computer's models with other people (2026-12-12): invite links for guests with a daily limit and an
        end date, kept by the computer ([local-anywhere.md](../product/local-anywhere.md#sharing-with-other-people))
- [x] **Shared models** (2026-12-12): share a connection from the account (a server, an endpoint or a key) with other
      accounts by invite link, with a daily limit per person, without giving out the key; on for everyone since
      2026-12-18 ([sharing.md](../product/sharing.md#shared-models)) ([#89](https://github.com/NeuralGTR/NeuralGTR/issues/89))
- [x] **Speed check for local models** (2026-12-11): how fast a model reads the prompt and writes on this computer
      (tokens per second), from **Your models**, to compare sizes and settings
      ([desktop.md](../product/local-models.md#speed-check)) ([#14](https://github.com/NeuralGTR/NeuralGTR/issues/14))
- [x] Scan the whole git history for secrets and personal details, and move the repository to its own organization,
      `github.com/NeuralGTR/NeuralGTR` (2026-12-06, [decisions.md](decisions.md#2026-12-06-the-repository-moves-to-the-neuralgtr-organization))
- [x] Owner: make the repository public (2026-12-07), then in the same sitting:
  - [x] **Discussions** on for the repository (not the organization, 2026-12-06): **Announcements**, **Q&A**, **Ideas**,
        **Show and tell**, with forms for Q&A and Ideas (`.github/DISCUSSION_TEMPLATE/`); the issue chooser, the feature
        request form, CONTRIBUTING.md, the FAQ and the contact page point questions and ideas there, so Issues stay for
        bugs and agreed features
  - [x] Protect `main` again (2026-12-07): **CI passed** and **cla** required for pull requests, no force-pushes or deletion (a free
        organization only offers this on public repositories)
  - [x] Remove `NEURALGTR_GITHUB_TOKEN` from the hosting: the changelog reads a public repository's releases without one
        (2026-12-07: never set on Heroku; on a Modal-only deploy, drop it from the `neuralgtr-web` secret if it's there)
- [x] A short demo GIF at the top of the README: a question about a file (2026-12-07, `scripts/readme/screenshots.mjs`,
      [web.md](../product/web.md#readme-images))
- [x] The README demo, the rest (2026-12-11): the download page, the desktop app's first run getting a local model and answering
      about the lease with it, and a short Code session fixing two failing tests ([web.md](../product/web.md#readme-images)) ([#65](https://github.com/NeuralGTR/NeuralGTR/issues/65))
- [x] The README demo remade (2026-12-13): only the app in use, with a moving pointer, typing and streamed replies: a chart
      from the local model, the model picker, a web search answer with sources, a Code session and Settings → Models
      ([web.md](../product/web.md#readme-images))
- [x] The README demo drawn by today's desktop app (2026-12-31): a chart, the model menu, a Code session's changes and
      Settings → Models ([web.md](../product/web.md#readme-images))
- [x] Owner: decide on a contributor agreement before outside contributions (needed only to relicense later): [CLA.md](../../CLA.md), checked by `.github/workflows/cla.yml`
- [x] **Terms of Service and Privacy Policy** (2026-12-01): `/terms` and `/privacy-policy`, linked from sign-up and the footer ([web.md](../product/web.md#terms-and-privacy-policy)); the owner still reviews the text and decides the governing law

## Next: bring your own model (see direction.md)
- [x] Owner: new direction, a private AI workspace with any model ([direction.md](../product/direction.md))
- [x] Check that message text never reaches server logs, before any privacy copy claims it
- [x] API keys for OpenAI-compatible providers: settings screen, keys encrypted per user, routing
- [x] Anthropic adapter, including tool calls (search, Python, visual answers)
- [x] Custom endpoints (OpenRouter, Ollama, LM Studio) behind the SSRF guard; local addresses on self-hosted builds only
- [x] Show which provider each chat goes to, with a note that its data policy applies
- [x] Flexible setup: extra headers, per-model options and raw request fields, a helper model, a model setup file ([providers.md](../product/providers.md))
- [x] Model catalog from models.dev: context window, longest reply, prices and vision for external models, fetched
      once a day, shown in the picker (`lib/models/catalog.ts`, [providers.md](../product/providers.md#model-catalog), 2026-11-26)
- [x] Presets for Mistral, Groq, Cerebras, Together and Fireworks: fixed address, the fields each one's docs list,
      chat models only in the list, catalog prices ([providers.md](../product/providers.md#providers), 2026-11-26)
- [x] Presets for local hosts: Ollama and LM Studio, with their default local address (editable) and no key needed
      ([providers.md](../product/providers.md#providers), 2026-12-07; [#20](https://github.com/NeuralGTR/NeuralGTR/issues/20), [#21](https://github.com/NeuralGTR/NeuralGTR/issues/21))
- [x] More presets (2026-12-14): Hugging Face, NVIDIA, DeepInfra, Moonshot, Qwen, Z.ai, MiniMax, Cohere, open-model hosts,
      Azure AI Foundry, Vercel AI Gateway, and local LiteLLM, vLLM, llama.cpp and Jan; a search box over them
      ([providers.md](../product/providers.md#providers))
- [x] **Connectors** (2026-12-14): a directory of app makers' remote MCP servers connected in one click, custom ones,
      Settings → Connectors and `ngtr mcp add <id>` ([connectors.md](../product/connectors.md))
- [x] **NeuralGTR as an MCP server** (2026-12-14): `ngtr mcp serve` for Claude, editors and other AI apps
      ([connectors.md](../product/connectors.md#neuralgtr-as-a-connector))
- [ ] Connectors in the browser-only web app: our server's MCP client, OAuth, tokens encrypted per account, Privacy
      Policy update ([#90](https://github.com/NeuralGTR/NeuralGTR/issues/90))
- [x] **App scoreboard** (2026-12-09): fixed Code and chat tasks run through the real app (`ngtr`) on each model, each
      checked by a test or a rule, with pass rates, 95% intervals and a regression check against an earlier report
      ([scoreboard.md](../product/scoreboard.md))
- [ ] More provider adapters; sign-ins with a provider subscription only where that provider's terms allow it.
      Prompt caching is under [Durable agent core](#durable-agent-core-and-editor-clients-2026-11-26)
  - [x] Azure: its v1 API is OpenAI-compatible (no `api-version`, the key as a bearer token), which the **Azure AI
        Foundry** preset already uses ([providers.md](../product/providers.md)) ([#19](https://github.com/NeuralGTR/NeuralGTR/issues/19))
  - [x] Amazon Bedrock as a preset on its OpenAI-compatible endpoint with a Bedrock API key (2026-12-18)
        ([#17](https://github.com/NeuralGTR/NeuralGTR/issues/17))
  - [ ] Google Vertex AI: its OpenAI-compatible endpoint takes only short-lived Google access tokens, so it needs an
        adapter that signs in with a service account and renews the token (security review) ([#18](https://github.com/NeuralGTR/NeuralGTR/issues/18))
  - ~~GitHub Copilot~~: dropped for now, since GitHub has no model API for third-party apps, only the Copilot SDK's own agent runtime (decisions.md, 2026-12-18) ([#97](https://github.com/NeuralGTR/NeuralGTR/issues/97))
  - [x] Sign in with a provider's plan instead of a key, for each provider whose terms allow it: only ChatGPT plans qualify (Anthropic forbids it, decisions.md, 2026-12-18; Google AI Ultra only in apps Google has approved, decisions.md, 2026-12-21), in the desktop app (2026-12-18, [providers.md](../product/providers.md#chatgpt-plan)) ([#98](https://github.com/NeuralGTR/NeuralGTR/issues/98))
- [ ] **OpenAI Responses API** next to `/chat/completions` for OpenAI models ([providers.md](../product/providers.md#openai-responses-api))
  - [x] The route for the OpenAI preset, translated in one place with Chat Completions as the fallback: streaming text,
        reasoning summaries, tool calls, images, usage and errors, and reasoning carried between tool rounds (2026-12-18,
        on for every OpenAI connection)
  - [ ] Reasoning carried across turns of a saved chat, the provider's own compaction for Code (an encrypted
        checkpoint that only works with the same model, so a model switch goes on from the full conversation), and its
        WebSocket mode ([#22](https://github.com/NeuralGTR/NeuralGTR/issues/22))
- [ ] ~~Later: one-command self-hosting of GTR~~ dropped (GTR archived, 2026-11-30) (GGUF exports published under a license the owner picks, `ollama run` / LM Studio steps, a one-line installer); needs the license decision first
- [ ] Store builds: report button on replies, age rating, `no-explicit` for the hosted models ([#23](https://github.com/NeuralGTR/NeuralGTR/issues/23))
- [ ] Owner: end-to-end encryption, explicit content on the web (age checks, payment processor); a paid plan only if
      one is ever added (the app is free, direction.md) ([#24](https://github.com/NeuralGTR/NeuralGTR/issues/24))

## Next: chats (see web.md)
Items from the Code list below that chats need as well, for every model (2026-11-25). Where both have it,
build it once in `web/src/lib/` and use it in both.

- [x] **Quick to load:** the website sends only the messages its interactive parts read, the app's catalogs come
      with its cached script, and Code, Settings, voice, the canvas, math and code highlighting load after the
      chat ([web.md](../product/web.md#loading-speed), 2026-12-06)
- [x] **Repair tool calls** in chats too (`web_search`, `fetch_url`, memory, skills, computer tools, `run_python`):
      one schema-based repair shared with Code (`lib/tools/repair.ts`), so small and local models stop failing
      on `"5"` for 5 or a JSON string (2026-11-25)
- [x] **Long tool results kept whole:** a fetched page, Python output or a computer result cut for the model
      but saved in full in this browser (IndexedDB, like big attachments), with `read_output` to read or
      search the rest instead of losing the middle (`lib/tools/tool-output.ts`, 2026-11-25)
- [x] **A structured chat summary:** instead of one free-form summary of about 250 words, a checkpoint the
      model updates (objective, requirements, decisions, files and sources, done, open), shared with Code's
      compaction (`lib/chat/checkpoint.ts`, 2026-11-25)
- [x] The chat summary written ahead of time (after a reply, past 75% of the window), so a long chat never waits
      on it (`summaryAhead`, `lib/chat/context.ts`, 2026-11-26)
- [x] **Retries that survive bad networks:** honour `Retry-After` (up to 15 minutes), back off on busy
      servers, and keep a reply going for up to an hour while the network is down (a phone between Wi-Fi and
      mobile data), following a background reply by id (`lib/chat/api-client.ts`, 2026-11-25)
- [x] **A last answer when tool rounds run out:** the last round's calls get a "not run" result and the
      message is sent once more with tools off, so the model answers with what it has (2026-11-25)
- [x] **Models know who they are** without fine-tuning: name, maker and platform first in every system
      prompt (`lib/models/identity.ts`, 2026-11-26)
- [x] **Images for every hosted model:** our vision model describes images for our text-only models
      (`lib/chat/image-describe.ts`, 2026-11-26)
- [x] **Voice input in the desktop app:** Whisper in the browser when there is no Whisper server and the
      browser's recognizer fails (`lib/voice/whisper-web.ts`, 2026-11-26)
- [x] **Citation numbers off by default:** `[n]` and source checks behind **Settings → Tools → Citation
      numbers** (2026-11-26)
- [x] **Steer a reply between tool rounds:** plain queued messages join the running reply before its next tool
      round (`lib/chat/steer.ts`, 2026-11-26)
- [x] **Steer search and deep research:** a message sent while the server searches or writes a report goes into
      that run (`POST /api/chat/replies/[id]`, the reply's inbox in `lib/server/replies.ts`, 2026-11-26)
- [x] **Prompts per model family** for the chat system prompt and Code's, around one shared core (2026-11-26,
      [web.md](../product/web.md#model-identity), [desktop.md](../product/code.md#prompts-per-model-family)).
      gpt-oss, Gemma, Qwen and Mistral probed in chats and in Code: two family notes (gpt-oss opens replies with its
      name and answers questions about itself with tools; Mistral, in Code only, mixes up tool arguments and commits
      unasked), the rest fixed in the shared wording (identity first in Code, a direct answer for questions about
      itself, report only what tool calls did) and the parsers. Notes match the model's name, so they also reach a
      family through the user's own provider
- [x] **Hosted Qwen3.6 35B follows its system prompt only in part:** the chat template was fine; the Modal servers
      ran with llama-server's DRY penalty on (0.8, the build's default: the deploy script never passed the flag) and
      temperature 1.0. DRY off and temperature 0.7 in `deploy/modal/gtr_gpu.py`, redeployed: identity 7/8 (the
      miss named itself right but left out the id), secret word and reply language 8/8, up from 0/8, 6/8 and 8/8 (2026-11-26, [decisions](decisions.md#2026-11-26-dry-off-on-the-modal-servers))
- [x] **MCP servers in chats** (desktop app first, the user's own servers): Settings → Tools → **MCP servers in
      chats**, changing calls asked in a native dialog ([desktop.md](../product/code.md#mcp-servers-in-chats), 2026-11-26)
- [x] **MCP OAuth sign-ins and input forms** (elicitation), in Code and chats (2026-11-26,
      [desktop.md](../product/code.md#signing-in-to-mcp-servers))
- [x] **Video input** on the hosted models that can watch (Qwen3.8 27B, Gemma 4 26B): a **Video** tag in the picker,
      clips up to 2 minutes, refused on other models with a pointer to the tag (2026-11-26, [web.md](../product/web.md#video))
- [ ] **Video input with the user's own providers** that take video (each has its own format) ([#25](https://github.com/NeuralGTR/NeuralGTR/issues/25))
- [x] **Longest context that fits** on every hosted model: Qwen3.8 and Gemma 131K, Mistral 64K per chat (2026-11-26,
      [hosting.md](../operations/hosting.md#context-windows))
- [x] **Usage allowance in model time** on our hosted models: 5-hour and weekly windows per account, a guest
      allowance per network, a site cap per month, meters in Settings → Usage, RateLimit headers (2026-11-26,
      [accounts.md](../product/accounts.md#usage-allowance))
- [x] **Real client addresses** for every per-IP limit (the proxy's X-Forwarded-For entry, IPv6 by /64) and a
      minimum version for the desktop app and `ngtr` (2026-11-26, [security.md](../operations/security.md#client-addresses))
- [x] **Chat window cap** on hosted models (64K, Code keeps the whole window; [hosting.md](../operations/hosting.md#context-windows), 2026-11-26)
- [x] **Hosting split** (planned 2026-11-30, live 2026-12-01, [decisions](decisions.md#2026-11-30-hosting-split-heroku-a-google-e2-micro-and-modal)):
      the web app on Heroku Basic at `neuralgtr.com` ([hosting.md](../operations/hosting.md#heroku)), deployed by
      GitHub Actions after CI passes on `main`; SearXNG on a free Google e2-micro behind a secret path
      ([hosting.md](../operations/hosting.md#the-searxng-vm)); GPU models on Modal
  - [x] The web app ready for Cloudflare in front: visitor addresses from `CF-Connecting-IP` (Cloudflare's addresses
        only) and caching headers (2026-11-30, [hosting.md](../operations/hosting.md#cloudflare))
  - [x] Cloudflare set up for `neuralgtr.com` as in [hosting.md](../operations/hosting.md#cloudflare) (2026-12-01; HSTS on: 6 months, subdomains, no preload)
- [x] **Legal pages read for users** (2026-12-01): `/terms` section 12 is now **Using our apps** (personal or work use,
      free; updates may change features; the name and logo are ours) instead of notes for forks, and `/terms` and
      `/privacy-policy` have a new layout (`components/site/legal.tsx`: tinted top with the date, a sticky list of
      sections on wide screens and a fold-out list on phones, numbered sections, a link to the other page). Checked at
      1440 px and 375 px.
- [x] **Sign in and sign up with Google** (owner, 2026-12-01; done: `web/src/lib/server/accounts/google.ts`,
      [accounts.md](../product/accounts.md#google-sign-in)). A NeuralGTR account
      can be made or opened with Google, and Google can be connected to or disconnected from an existing account in
      **Settings → Security**. Sign-in and account linking are sensitive code (AGENTS.md, Security): reviewed as such
      ([security.md](../operations/security.md#checks-done-2026-11-24)).
  - **Protocol:** OpenID Connect server flow (authorization code), straight HTTP with no SDK: Google's discovery document
    `https://accounts.google.com/.well-known/openid-configuration` (`authorization_endpoint`
    `https://accounts.google.com/o/oauth2/v2/auth`, `token_endpoint` `https://oauth2.googleapis.com/token`). Scope
    `openid email profile`, `response_type=code`, `prompt=select_account`, a random `state` and `nonce`, and PKCE
    (`S256`; Google lists it in `code_challenge_methods_supported`). The code is traded server-to-server with the client
    secret over HTTPS, so per Google's docs the `id_token` from that reply can be read without checking its signature;
    still check `iss` (`https://accounts.google.com` or `accounts.google.com`), `aud` = our client id, `exp`, and `nonce`.
    Ask for no refresh token (no `access_type=offline`) and keep no Google tokens: we only need who it is.
  - **Identity:** key the link on the token's `sub` (stable, never reused; up to 255 ASCII characters), never on the
    email, which can change. Use `email` only when `email_verified` is true.
  - **Settings:** `NEURALGTR_GOOGLE_CLIENT_ID` and `NEURALGTR_GOOGLE_CLIENT_SECRET` (a Web OAuth client in Google Cloud →
    Google Auth Platform; the consent screen's branding needs the home page, `/privacy-policy` and `/terms`). Redirect URI
    `<site>/api/auth/google/callback`, one per host it runs on (`https://neuralgtr.com/...`, `http://localhost:3000/...`
    for development). Unset = no Google button and the routes answer 404. Add them to the env tables in
    docs/product/accounts.md#settings-environment and docs/operations/hosting.md; Heroku config vars, never committed.
    Google sign-in is free; no cost note needed. The secret is a secret: never logged, never sent to the browser.
  - **Database:** a new migration at the end of `MIGRATIONS` (`web/src/lib/server/accounts/schema.ts`; never edit a
    shipped one), and add the table to `TABLES` there (`resetDatabaseForTests` and `scripts/sqlite-to-postgres.mts` use it):
    `CREATE TABLE user_identities (provider TEXT NOT NULL CHECK (provider IN ('google')), subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, email TEXT NOT NULL DEFAULT '', created_at BIGINT
    NOT NULL, last_used_at BIGINT, PRIMARY KEY (provider, subject)); CREATE INDEX user_identities_user ON
    user_identities(user_id);` plus `UNIQUE (provider, user_id)` (one Google account per NeuralGTR account).
    The flow's one-time state can go in `auth_challenges`, but its `purpose` CHECK only allows `'register'`/`'login'`,
    so the migration must widen it (drop and re-add the constraint with `'google'`), or use a small table of its own
    (`oauth_states`: id = sha256 of the cookie token, purpose `signin` | `link`, user_id for link, nonce, PKCE verifier,
    `next`, terms flag, created/expires), swept by `sweepExpired` (`user-admin.ts`) like the other short-lived rows.
  - **New code:** `web/src/lib/server/accounts/google.ts` (server-only): `googleConfig()`, `startGoogle(purpose, …)` →
    authorize URL + state cookie token, `finishGoogle(stateToken, code, client)` → claims, `linkGoogle`, `unlinkGoogle`,
    `signInWithGoogle`. Export through `store.ts`. The token request is to a fixed Google host, not a user-chosen URL,
    so it doesn't go through the SSRF guard; give it a timeout.
  - **Routes** (all through `handler`/`userHandler` in `http.ts`; rate-limit per `networkOf(client.ip)` like
    `/api/auth/passkey`):
    - `GET /api/auth/google?next=/path&intent=signin|signup` → 302 to Google, sets a 10-minute httpOnly state cookie
      (`cookie(request, "ngtr_google", token, 600)`, `__Host-` on HTTPS). `next` through `safeNext` (`lib/accounts/client.ts`).
    - `GET /api/auth/google/callback?code&state` → takes the state (DELETE … RETURNING, once only), compares it with the
      cookie, trades the code, then: a known `sub` → sign in; else, for sign-up, create the account; for linking, link.
      Ends with a 302 to `next` (or `/login?google_error=…`) and `signInHeaders(request, token, [clear state cookie])`.
      Because Google sends the browser back with a top-level GET from accounts.google.com, the session cookie stays
      `SameSite=Lax` (sent on top-level navigation) and `checkOrigin` skips GET; the state + cookie pair is the CSRF check.
    - `POST /api/account/google` `{action: "link"}` → returns the authorize URL for a link (re-auth first, below);
      `DELETE /api/account/google` → unlink.
  - **Sign-in rules:**
    - A known `sub` signs in that account: `assertCanSignIn` (suspended, admin-only console), then `startSession(user,
      client, "google")`. If the account has two-step on, give an `mfa` challenge like a password sign-in
      (`createSession(…, "mfa")` → `/login` MFA step), since Google is one factor to us. Don't add `"google"` to
      `STRONG_METHODS`: the admin console still needs a passkey or the code (`adminHandler`), and `ADMIN_AUTH` in
      `lib/surface.ts` stays without the Google routes (no Google sign-in on the admin host).
    - An unknown `sub` whose verified email matches an existing account: **don't** link it on its own (account
      takeover risk: an attacker's Google account with someone's address, or a pre-made account). Send them to `/login`
      with "An account with this email exists. Sign in, then connect Google in Settings → Security."
    - An unknown `sub` with no account: sign-up, only if sign-up is open (`createUser` checks `getSettings().signup`;
      invite mode needs the invite code carried through the state). The Terms must be agreed: the `/login` sign-up step
      keeps the existing checkbox and sends `acceptTerms` into the state, and `termsVersion: LEGAL_VERSION` is saved as
      today. A sign-in click from the plain sign-in step that would create an account goes to a short "Create an
      account with Google?" step with the Terms checkbox instead of creating it silently. Name from the token's `name`.
    - `createUser` today always makes a password (unusable `!unset$…` hash when none is given); keep that for Google
      accounts. Record `account.signup` with `detail.method: "google"`.
  - **Accounts with no password:** a Google-made account has an unusable password hash, and every re-auth today is
    `requirePassword` (email change, 2FA setup/disable, recovery codes, passkey add/remove, account deletion; in
    `users.ts`, `auth.ts`, and the passkey routes). Add a `has_password`-style check (hash starts with `!unset$`) and
    let those accept a fresh Google re-auth instead (a link-style round trip with `prompt=login` that sets a short
    "recently re-authenticated" mark on the session, e.g. 5 minutes), or offer **Set a password** first. Without this
    those users can't delete their account, which the Privacy Policy promises.
  - **Connect / disconnect (Settings → Security, `components/account/account-settings.tsx`):** a **Google** row next to
    Passkeys and Password: "Not connected" + **Connect Google** (password first, like adding a passkey, so a borrowed
    session can't add its own way in), or the linked Google email + **Disconnect**. Disconnect needs the password, so
    an account made with Google sets one first (a passkey alone can't confirm a sensitive change later). Both call
    `secureSessions` (other devices signed out, this one rotated), as a passkey change does. Audit `account.google_link` /
    `account.google_unlink`; add them and `methods.google` to the labels in Activity and Devices
    (`account-settings.tsx`, the `account.accountPage` catalog), and to `securityActivity` (it already shows every
    `account.%`). `toPublic`/`PublicUser` gets `google: boolean` (or the linked email in `AccountDetails`), and
    `exportAccount` (`admin.ts`) lists the identity (provider, email, dates, not the `sub`, or the `sub` too: it is
    the user's own data).
  - **Sign-in page (`components/account/auth-page.tsx`):** a **Continue with Google** button on the sign-in and sign-up
    steps, under the passkey one, a full-page link to `/api/auth/google?next=…&intent=…` (not a popup). Google's
    branding rules for the button (its logo and wording) apply. Hide it when `SessionInfo` says Google is off (add
    `google: boolean` to `SessionInfo`, `/api/auth/session`) and on the admin console. Show `?google_error=` messages.
    All new words go in `web/src/messages/en/account.json`. Check at 375 px.
  - **Desktop app and extension:** they sign in by opening the service in the browser (device links,
    docs/product/desktop.md#signing-in), so Google works there through `/login` with no app change. The account page
    inside the desktop app goes through `accountRoute` (`web/src/lib/accounts/features.ts`): `/api/account/google` would be
    forwarded as `account`, but connecting needs Google's page in a browser, so open it on the service's site like
    adding a passkey (`site` from `useDesktopAccount`). Test it in a desktop build (desktop/AGENTS.md: build with
    `NEURALGTR_ACCOUNT_SERVER`).
  - **Terms and Privacy Policy (same change, bump `LEGAL_VERSION` in `web/src/lib/legal.ts`):** Privacy s3 "With an
    account": with Google we keep your Google account id and its email and name, and no Google password or tokens;
    s7 "Who processes data for us": Google, when you sign in with it (under Google's own privacy policy); Terms s2
    "Your account": you can sign in with Google, and keeping that account safe is on you too. Check the promises in
    docs/product/direction.md still hold (they do: no new data use).
  - **Tests** (vitest, real PGlite like `accounts.test.ts`/`passkeys.test.ts`; stub `fetch` for Google's token endpoint
    with a real-shaped reply): state used once and bound to its cookie; wrong `iss`/`aud`/`nonce`/expired token refused;
    `email_verified: false` refused; known `sub` signs in; existing email is not auto-linked; sign-up closed/invite
    honoured; Terms required; suspended account refused; two-step still asked; Google sign-in never opens the admin
    console; link needs the password and fails when the `sub` is on another account; unlink refused when it's the only
    way in; both rotate sessions; the migration applies on top of the last one. Run `npm run lint`, `npm test`,
    `npm run build`.
  - **Docs:** docs/product/accounts.md (a **Google sign-in** section, the routes in **API routes**, **Security
    design**), docs/operations/hosting.md (env vars, the redirect URI), docs/project/decisions.md (why: OIDC by hand
    over a library, no auto-linking by email, Google not a strong method), docs/operations/security.md, and the
    platform terms note AGENTS.md asks for (Google API Services User Data Policy, branding guidelines).
- [ ] **Load test the hosted models** with the allowance on and record the numbers in hosting.md (owner: needs the GPU key) ([#26](https://github.com/NeuralGTR/NeuralGTR/issues/26))
- [x] **Reasoning effort per model:** Settings → Models offers only the levels a model takes (Qwen3.8, gpt-oss and
      external models), and the server drops any other (2026-11-26)
- [x] **Image and video generation** in chats with any provider that offers it (cost note and cap per AGENTS.md;
      2026-11-27, [web.md](../product/web.md#image-and-video-generation))
- [x] **Usage and cost per chat:** tokens per reply and per chat and, for the user's own keys, the price from the
      model catalog (`lib/chat/chat-usage.ts`, 2026-11-26)
- [x] **A spending cap** per chat or per day for the user's own keys, from the same usage ([web.md](../product/web.md#spending-limits), 2026-11-26)
- [x] **Ask about part of a reply:** select text in a reply and comment on it or ask about it, quoted in the
      next message ([web.md](../product/web.md#quotes-in-messages), 2026-11-26); the toolbar on replies was removed
      (owner, 2026-12-19), quotes typed or pasted still show as quotes
- [x] **Collapse long messages** and **side questions** that are answered without becoming part of the chat
      (2026-11-26); side questions are now in Code only ([code.md](../product/code.md#side-questions-in-code), 2026-12-19)
- [x] **Scheduled chats:** a prompt that runs on a schedule ("every morning, the news on X") on our servers and
      leaves the reply in a chat, with a cap on runs ([web.md](../product/web.md#scheduled-chats); behind
      `NEURALGTR_SCHEDULED_CHATS`)
- [x] **A cron for scheduled chats on Modal,** so they run on time while the site sleeps
      ([hosting.md](../operations/hosting.md#scheduled-chats))
- [x] **Word and Excel attachments:** read the text of `.docx` and `.xlsx` files (sheets as tables) like PDFs,
      in the browser, in chats and Code (580c118, 2026-11-27)
- [x] **Smaller images before sending:** an attached image or screenshot is scaled to at most 1,024 px on its longest
      side as a JPEG (`MAX_IMAGE_SIDE` in `lib/chat/attachment-content.ts`) in the web app, desktop Code, the extension's
      side panel and, since 2026-12-11, `ngtr`'s attached and pasted images (`desktop/cli/attach.ts`, pure JavaScript so
      the npm package stays one file; WebP goes as it is) ([#27](https://github.com/NeuralGTR/NeuralGTR/issues/27))
- [x] **Realtime voice:** speech-to-speech with a provider's realtime model where the user has one, next to
      today's speech-to-text → model → text-to-speech voice mode (bd6ae78, 2026-11-27)
- [x] **Translation layer:** message catalogs in ICU MessageFormat for the web app, the desktop main process and
      `ngtr` (English as the source, plurals by locale, typed keys, `Intl` formats, locale negotiation, a lint rule
      and a catalog test; [i18n.md](../product/i18n.md), 2026-11-30)
- [x] **`ngtr`'s own language:** `/language` and `--language`, else the terminal's; its menus, modes and help follow it
      ([i18n.md](../product/i18n.md#choosing-the-language), 2026-12-21)
- [x] **UI strings onto the catalogs, web UI** (English only for now): every page, component and hook in `web/src`
      (chat, Settings, Code, accounts, sharing, phone pairing, the admin console, the website), checked by the lint
      rule across `app/`, `components/` and `hooks/` ([i18n.md](../product/i18n.md#migrated-areas), 2026-11-30)
- [x] **UI strings onto the catalogs, `lib/` and the last hooks:** status and error text built in `lib/` (reply errors
      and retries, wait status, tool runs, spend, Code activity, goals, limits, automations, schedules, model blurbs and
      tags, tips, parse errors of visual answers), default chat titles, slash-menu hints and the **Your data** switches;
      dates, numbers and lists through the formatter ([i18n.md](../product/i18n.md#migrated-areas), 2026-11-30)
- [x] **Account email** (owner, 2026-12-06): one mail module through Resend for **Forgot your password?** links and
      security alerts (new device; password, email and two-step changes), with a daily cap; off until configured
      ([mail.md](../product/mail.md))
- [x] **Verify email addresses:** a confirmation link at sign-up and on an email change; until confirmed, no security
      alerts and no sharing ([mail.md](../product/mail.md#confirming-the-address), 2026-12-09)
- [x] **Bot check on sign-up and Forgot password:** Cloudflare Turnstile, off until its keys are set, failing closed
      ([accounts.md](../product/accounts.md#bot-check), 2026-12-09)
- [x] **UI strings onto the catalogs, the rest:** errors from `app/api/`, the desktop's other dialogs and menus, `ngtr`
      and the extensions ([i18n.md](../product/i18n.md#migrated-areas), 2026-12-11) ([#29](https://github.com/NeuralGTR/NeuralGTR/issues/29), [#30](https://github.com/NeuralGTR/NeuralGTR/issues/30), [#31](https://github.com/NeuralGTR/NeuralGTR/issues/31), [#32](https://github.com/NeuralGTR/NeuralGTR/issues/32))
- [x] **More languages:** German, French, Spanish, Portuguese (Brazil), Japanese and Simplified Chinese for the UI and
      the README, addresses per language for the website and docs, and a language setting
      ([i18n.md](../product/i18n.md#translations), 2026-12-20) ([#33](https://github.com/NeuralGTR/NeuralGTR/issues/33))

### Workspace and teams (2026-12-06)
Gaps found when comparing NeuralGTR with other open-source AI workspaces and local-model apps. Every item keeps the
privacy promises in [direction.md](../product/direction.md); one that would change what is collected updates the terms
and privacy policy first.

- [ ] **Knowledge bases:** named collections of documents (files, folders, links) indexed once and searched with the same
      hybrid search as attachments ([web.md](../product/web.md#knowledge-bases)) ([#34](https://github.com/NeuralGTR/NeuralGTR/issues/34))
  - [x] Attached to a project or a chat; kept on the device, or synced encrypted with an account; given to someone else as
        a file (2026-12-10)
  - [x] Attached to a model preset (2026-12-10)
  - [ ] Shared with a team, once there are teams
- [ ] **Text from scans:** OCR for scanned PDFs and photos of pages in attachments and knowledge bases, with a
      local model where one can do it; transcripts of video links where the site offers them ([#35](https://github.com/NeuralGTR/NeuralGTR/issues/35))
  - [x] A scanned PDF attached in a chat or Code goes to a model that sees as one picture per page, the first 20
        (2026-12-10, [web.md](../product/web.md#how-it-works))
  - [ ] OCR for knowledge bases, projects and models that can't see
- [ ] **Model presets:** a saved model with its own name, system prompt, options, knowledge and tools, picked like a
      model; shareable with a team. Extends Code's [model variants](#agents-ngtr-and-remote-machines-2026-11-27) to chats ([#36](https://github.com/NeuralGTR/NeuralGTR/issues/36))
  - [x] Made in Settings → Models → Presets and picked first in the chat's model picker: name, model, instructions,
        temperature, reply length, reasoning effort, Think and Search, knowledge bases; synced with the settings
        (2026-12-10, [web.md](../product/web.md#model-presets))
  - [ ] Shared with a team, once there are teams
- [ ] **Prompt library:** saved prompts with variables (typed fields, the clipboard, the date) used with `/` in the
      composer; your own, or shared with a team ([#37](https://github.com/NeuralGTR/NeuralGTR/issues/37))
- [x] **Try a reply again with another model** (2026-12-21): a button beside **Regenerate** asks the same question to a
      model you pick, and the ‹ 1/2 › arrows flip between the answers; the first step towards comparing models
      ([web.md](../product/web.md#try-with-another-model)) ([#107](https://github.com/NeuralGTR/NeuralGTR/issues/107))
- [ ] **Compare models:** one message answered by two or more models side by side, the user keeping the reply they
      prefer; picks and thumbs up/down stay on the device and can show a personal leaderboard. Never used for training
      (direction.md). A design is proposed in the issue ([#38](https://github.com/NeuralGTR/NeuralGTR/issues/38))
- [ ] **Image editing:** edit an attached or generated image with a prompt (and a mask), on providers that offer it
      ([web.md](../product/web.md#image-and-video-generation)) ([#45](https://github.com/NeuralGTR/NeuralGTR/issues/45))
- [ ] **A code runner on a server:** run Python with any package (a Jupyter kernel or a sandboxed container the user
      or their team runs) where the in-browser runner can't; the in-browser one stays the default ([#39](https://github.com/NeuralGTR/NeuralGTR/issues/39))
- [ ] **Plugins for chats on the server:** a team's own filters and actions around a reply (before the request,
      after the reply, a button on a message), sandboxed like Code's [plugins](../product/code.md#plugins);
      security review first ([#40](https://github.com/NeuralGTR/NeuralGTR/issues/40))
- [ ] **Teams:** user groups, with which models, tools, knowledge and presets each group may use, held on the server
      ([accounts.md](../product/accounts.md#staff-roles) has staff roles only) ([#41](https://github.com/NeuralGTR/NeuralGTR/issues/41))
- [ ] **Company sign-in:** any OIDC provider next to Google, SCIM to add and remove people from the company's
      directory, LDAP for self-hosted teams ([#42](https://github.com/NeuralGTR/NeuralGTR/issues/42))
- [ ] **Working together:** shared notes, channels where people and a model talk in one thread, comments on a
      reply, and notifications for them ([#43](https://github.com/NeuralGTR/NeuralGTR/issues/43))
- [ ] **Webhooks** for a self-hosted team: sign-ups, finished scheduled chats and reports sent to an address the team
      sets (through the SSRF guard) ([#46](https://github.com/NeuralGTR/NeuralGTR/issues/46))
- [ ] **Messaging apps:** chat with your models from Telegram, Slack or Discord, with an allowlist of who may and a
      daily limit; design first ([#101](https://github.com/NeuralGTR/NeuralGTR/issues/101))
- [ ] **Several web servers at once** for big self-hosted teams: shared state (rate limits, reply streams, the
      relay) in a store such as Redis instead of one process's memory ([#44](https://github.com/NeuralGTR/NeuralGTR/issues/44))

## Next: NeuralGTR Code (see desktop.md)
- [x] Desktop parity (owner, 2026-11-26): Scheduled and sharing in the desktop app, the account page inside the app (password, two-step, sessions, export, deletion; session rotation kept), synced data cleared on every sign-out ([desktop.md](../product/desktop.md#signing-in), [sync.md](../product/sync.md#signing-out))
- [x] The account's model providers in the desktop app, through the account service (keys stay there), with a switch per account feature in Settings → Your data ([desktop.md](../product/desktop.md#your-accounts-providers))
- [x] Hosted models in the desktop app from the service, as `ngtr` and the extension get them: the web's model list, the account or guest allowance, no GPU key in the app (2026-12-09, [desktop.md](../product/desktop.md#hosted-models), [decisions](decisions.md#2026-12-09-the-desktop-app-gets-hosted-models-from-the-service))
- [x] Check the parity work live in a desktop build: synced chats gone after sign-out, Account opens in the app, share links use the service address (checked live 2026-11-26)
- [x] Redesign the web Code page (`web/src/components/code/code-page.tsx`, owner, 2026-11-26): clear hero, short feature rows, real screenshots of NeuralGTR Code in light and dark (`web/public/site/changes-*`, 1600px; originals in `docs/images/code-shots/`), checked at 375px
- [x] Owner's decision: let tool-capable models decide when to search (the `web_search` tool, as other assistants do) instead of searching before every reply in auto mode; keep pre-search for **Always** and models without tools (2026-11-26, [search.md](../product/search.md#when-the-search-runs-before-the-reply)). GTR v8 grounded rows use the pre-search format
- [x] Coding agent in a folder: sandboxed commands, diffs, checkpoints, plan mode, read-only subagents, Inspector
- [x] **`@` mentions in the Code composer** (owner, 2026-12-06): files, folders, line ranges and references from a menu
      as you type, attached when sent, with `ngtr`'s syntax ([desktop.md](../product/code.md#mentions))
- [x] **Faster tool use** (owner, 2026-12-06): a reply's reads run at the same time, and `read_files`, `outline` and
      `list_dir` with `depth` cut the steps a task takes ([desktop.md](../product/code.md#tools))
- [x] **Project map** (2026-12-09): the project's most-used files and their main declarations in Code's prompt, ranked
      by which files use which and tilted toward uncommitted changes, made once per session
      ([desktop.md](../product/code.md#project-map))
- [x] **Projects with several folders** (owner, 2026-12-01): pick several folders at once or add them later; kept with the project for every later session, with checkpoints, instructions and the sandbox covering them all ([desktop.md](../product/code.md#projects-with-several-folders)); `ngtr` extra folders still open
- [x] Computer access: terminal and files outside the project, asked in a native dialog every time ([desktop.md](../product/code.md#computer-access))
- [x] Computer access on by default in the desktop app (owner, 2026-11-25): no button to click first, the native dialog is the ask; Settings and Inspector switches turn it off
- [x] **Screen control** (owner, 2026-11-28; [desktop.md](../product/code.md#screen-control)): chats and Code in
      the desktop app can see and use the computer's apps: screenshots, then clicks, typing, scrolling and keys, on
      macOS, Windows and Linux (X11 and Wayland's portal), through the `ngtr-input` helper. The screen's edges glow and
      a cursor glides to each click, with a bar to pause or stop (Esc too); per-app questions in the main process's
      native dialog when turned on (every action on Wayland); password managers refused, terminals and system settings
      read-only; standard tools for any model
- [x] Screen control on by default (owner, 2026-11-30): `NEURALGTR_SCREEN_CONTROL` removed; the first use asks once in a
      native dialog and keeps the answer, a no turns it off until **Settings → Tools → Screen control** turns it on
- [x] Background app control (2026-12-07; [desktop.md](../product/code.md#background-app-control)): the `app_*` tools use one
      named app's window without the user's pointer or keyboard, on macOS, Windows and X11; the model prefers them to the
      whole screen, starts an installed app with `app_open` instead of a command, and the chat shows the window live
- [ ] Use screen control by hand on Windows and Linux (X11 and Wayland), background app control included, not only in CI ([#47](https://github.com/NeuralGTR/NeuralGTR/issues/47))
- [ ] ~~GTR image rows for screen control~~ dropped (GTR archived, 2026-11-30): screenshots with the right point to click, once the SFT export carries
      images (text rows are in v9's mix, [model-versions.md](../models/model-versions.md#needed-changes))
- [x] Several Code sessions on the same project at once, each shown with what it is doing (owner, 2026-11-25; [desktop.md](../product/code.md#several-sessions-and-worktrees))
- [x] Sessions that coordinate: a project board (`team_board`) of what each session is doing and which files it
      holds, messages between sessions (`message_session`), waiting for one another (`wait_for_sessions`), and a
      file a working session edited held until its turn ends, so two sessions never edit the same file at once
      (2026-11-26, [desktop.md](../product/code.md#sessions-that-work-together))
- [x] A lead session that splits a task, starts helper sessions for the parts (each a full session in its own
      worktree) and merges their branches (`start_helper`, `merge_helper`; 2026-11-26,
      [desktop.md](../product/code.md#helper-sessions))
- [x] GTR training rows for the team tools (board, messages, helpers, merges), so GTR leads a team well (v9; the
      tools work with any capable model without them): `team_lead`, `held_file` and `helper` scenarios in
      `neuralgtr/synthetic/codeagent.py`, every row offering the team tools as the app does (2026-11-28)
- [x] Sandbox on or off per project, off by default, turning it off confirmed in a native dialog; the permission modes work the same either way (owner, 2026-11-26; [desktop.md](../product/code.md#turning-the-sandbox-on-or-off))
- [x] Per-session worktrees (opt-in) so parallel sessions can work on separate branches and be merged after review ([desktop.md](../product/code.md#worktrees))
- [x] **Accounts and sync in the desktop app** (2026-11-26): sign in to the hosted NeuralGTR service from the app
      by approving it once in the browser (guest mode stays); chats, projects, memories, settings and scheduled chats
      sync the way the web app's do. Code sessions and automations run only on their computer; a short copy of each
      session syncs to be seen in a browser (2026-12-07) ([desktop.md](../product/desktop.md#signing-in))
- [ ] Every platform (owner, 2026-11-25): macOS on Apple silicon and Intel (separate or universal builds),
      Windows (x64 and arm64), and Linux on every common distribution and package format
      (deb, rpm, AppImage, Flatpak, Snap, AUR; check the current list when this starts), each with a working command sandbox ([#5](https://github.com/NeuralGTR/NeuralGTR/issues/5))
  - [x] Zip packages for macOS, Windows and Linux (of the Electron app; today's packages are made in `app/packaging/`)
  - [x] Intel and arm builds: Mac apps for Apple silicon and Intel, Windows x64 and arm64, Linux x64 and arm64 (today the
        **Native app builds** workflow; [desktop.md](../product/desktop.md#builds))
  - [x] Installers and the main Linux formats: the Windows Squirrel installer, `.deb`, `.rpm` and AppImage
  - [x] The command sandbox on Linux: bubblewrap with the same policy as macOS ([desktop.md](../product/code.md#the-sandbox-on-linux))
  - [x] Flatpak, Snap and AUR packages: a Flatpak whose Code commands run on the computer through `flatpak-spawn --host`
        (with its bubblewrap), a classic Snap and a PKGBUILD ([desktop.md](../product/desktop.md#flatpak));
        publishing them waits on the owner's Flathub, Snap Store and AUR accounts
  - [x] A command sandbox on Windows: a restricted, low-integrity token started by a Rust helper, with the same
        policy for writes and reads ([desktop.md](../product/code.md#the-sandbox-on-windows))
  - [x] Network off for sandboxed commands on Windows: a hidden sandbox account and a firewall rule, set up once by an
        administrator ([desktop.md](../product/code.md#network-off-on-windows))
  - [x] The Code terminal on Windows: PowerShell in ConPTY, through the terminal service below (2026-11-27,
        [desktop.md](../product/code.md#terminal))
- [x] A terminal version of NeuralGTR Code: the same agent, tools and sandbox run from a command, for SSH sessions,
      scripts and CI, with a headless mode (`-p`, `--no-input`). Named **NeuralGTR Code** like the app's, run as
      `ngtr` (owner, 2026-11-25; built 2026-11-26, [desktop.md](../product/code.md#ngtr))
  - [x] A full-screen text interface for it, and an npm package to install it from (`npm run cli:pack`; publishing waits on the licence)
  - [x] **A redesign of the full-screen interface** (2026-11-26): our own block-letter start screen, the prompt as
        a raised panel with a bar in the mode's colour, `folder:branch` footer, message panels, quiet tool rows with
        icons, command and diff panels with line numbers, a warning panel for questions, the / menu as a floating
        panel; 24-bit or 256 colours, dark or light from the terminal's background (`NGTR_THEME` overrides)
        ([desktop.md](../product/code.md#the-full-screen-interface)). Designed with opencode's TUI as a reference
        only, nothing copied.
    - [ ] Check it by hand in real terminals (iTerm2, Terminal.app light and dark, 80 and 50 columns); so far checked
          in a rendered preview and the tests ([#48](https://github.com/NeuralGTR/NeuralGTR/issues/48))
  - [x] `npm run cli`'s `import.meta` warning: `ngtr` never reads PDFs; the warning came from the agent loop importing
        the attachment module, now split (`web/src/lib/chat/attachment-content.ts`) so `ngtr` doesn't bundle the PDF code

### Long sessions, extensions and more clients (2026-11-25)
What NeuralGTR Code still lacks next to the leading coding agents, roughly in order of value for
the cost. Each item works with any model, not only GTR.

- [x] **Full tool output kept whole.** A result past about 2,000 lines / 50 KB is cut to its head and tail
      for the model, and the whole text is kept in the browser for 7 days (IndexedDB) under an id the agent
      reads with `read_output` (lines by offset, or the ones that match a pattern); the desktop side passes up
      to 8M characters instead of clipping at 30K (`lib/tools/tool-output.ts`, 2026-11-25)
- [x] **Repair tool calls** before they run, only where the tool's schema makes it unambiguous: arguments
      sent as a JSON string, numbers and booleans as text (`"20"`), `null` placeholders, unknown extra
      fields, tool names from other harnesses (`bash` → `run_command`); one module shared with chats
      (`lib/tools/repair.ts`, 2026-11-25)
- [x] GTR training rows for the slips tool-call repair fixes, so the model makes fewer of them (v9; repair
      works with any model without it): clean calls where requests invite a slip (`plain_calls` in
      `codeagent.py`, other products' tool words in `tooluse.py` and `apptools.py`, 2026-11-28)
- [x] **Compaction** so a session can run for hours: a structured checkpoint (objective, requirements,
      decisions, files, done, open with the next move; the chat summary's format) that later passes update
      rather than rewrite; 15% of the window (at least 16K tokens) kept free; detail given up in steps
      (clip outputs, drop outputs, messages only) (2026-11-25, [desktop.md](../product/code.md#compaction))
- [x] Compaction written in the background before the limit (from 80% of it), so a step waits only when the
      limit comes first (2026-11-26, [desktop.md](../product/code.md#compaction))
- [x] **Long commands go to the background** when they pass their timeout instead of being killed, and the
      agent is told when a background command ends instead of polling `read_background` (2026-11-26)
- [x] **Retries for model calls:** exponential backoff, `Retry-After` honoured up to 15 minutes, a separate
      budget of up to an hour while the network is unreachable (DNS fails, no route), following a lost
      background reply by id (`lib/chat/api-client.ts`, 2026-11-25)
- [x] A model call that never answers (a hung request) retried twice before the error is shown (2026-11-26)
- [x] **Prompt rules:** treat unfamiliar files as the user's work, never revert changes the agent didn't make,
      no work beyond the request, subagents only when asked, the final answer leads with the outcome
- [x] **Messages sent mid-turn steer the task** (added to the running turn) instead of waiting or replacing it
- [x] **At the step limit,** one last turn with tools off that says what is done, what is left and what to do
      next (`STEP_LIMIT_NOTE`, `lib/agent/loop.ts`, 2026-11-25)
- [x] **Saved approvals per project** for sandboxed commands (`npm test`, `git status *`), with wildcard rules
      and deny rules that always win; stored in the app's state, never in `.neuralgtr/`, and never for
      computer access, which keeps asking every time
- [x] **Formatters after edits** found and run on their own (prettier, ruff, gofmt, rustfmt, ...), not only as a hook
- [x] **Prompts per model family** around one shared harness section, for families that work better with
      their own wording (2026-11-26, [desktop.md](../product/code.md#prompts-per-model-family))
- [x] **An `apply_patch` tool** (multi-file patches) next to `edit_file`, for models trained on it (2026-11-26,
      [desktop.md](../product/code.md#apply-patch))
- [x] **Goal mode:** `/goal <objective>` keeps working across turns until a check says done or blocked, with a
      round limit and a stop after repeated stalls (2026-11-26, [desktop.md](../product/code.md#goal-mode))
- [x] **Subagents that edit,** each in its own worktree, ending in a branch to merge; always asked, no subagents
      of their own (2026-11-26, [desktop.md](../product/code.md#subagents-that-edit))
- [x] **Subagents in the background:** an editing subagent that keeps running while the main turn goes on, and
      the agent is told when it ends (2026-11-26, [desktop.md](../product/code.md#subagents-in-the-background))
- [x] **Rewind to a message:** files, conversation or both go back, and the Inspector jumps to an earlier
      prompt (2026-11-26, [desktop.md](../product/code.md#rewind))
- [x] **Find past work:** search across sessions (also the agent's `search_sessions` tool), unread marks,
      archiving finished sessions (2026-11-26, [desktop.md](../product/code.md#finding-past-work))
- [x] **Changed files by turn** in a session's history: every turn keeps its card, earlier ones folded (`filesByTurn`,
      2026-11-26, [desktop.md](../product/code.md#where-your-files-are))
- [x] **Automations:** agent runs on a schedule in a project, unattended, with caps on runs (2026-11-26,
      [desktop.md](../product/code.md#automations))
  - [x] In their own worktree, archived when done, the work left on a branch (2026-11-26,
        [desktop.md](../product/code.md#automations-in-a-worktree))
- [x] **MCP:** OAuth sign-ins that stay signed in, connections shared between sessions, input forms
      (elicitation), and reading MCP resources (2026-11-26, [desktop.md](../product/code.md#signing-in-to-mcp-servers))
- [x] **The agent loop on the server side** (the desktop app's background process) so a turn keeps
      running when the window closes or reloads; needed for the terminal version, automations and phones.
      [agent-host.md](../product/agent-host.md), steps 1–5 done 2026-11-26: the protocol, the host in a background
      process, sessions on disk, turns that survive the window (tray, notifications), `ngtr`
- [x] **A browser the agent can drive** for the user's dev server (open, click, screenshot), and terminals
      that survive an app restart (2026-11-26, [desktop.md](../product/code.md#the-agent-browser),
      [terminal](../product/code.md#terminal)); docked in the Inspector's **Browser** tab, with back, forward,
      reload and an address field for you (2026-11-26)
- [x] A diff docked beside the chat: the Inspector's Changes view, docked on wide windows
- [x] **Smaller UI pieces:** comment on selected code, quieter transcripts, and in Code the long-message fold
      and side questions that chats already have (2026-11-26, [desktop.md](../product/code.md#commenting-on-code))
- [x] **A protocol and SDK for the agent:** one documented API that the desktop app, the terminal version and
      scripts all drive, so a session started in one can be watched and steered from another (2026-11-26,
      experimental: [agent-host.md](../product/agent-host.md#the-wire))
- [x] **Paired devices:** follow and steer a Code session running on your computer from your phone, with a
      phone-sized page: pair with a QR code, end-to-end encrypted through a relay on a NeuralGTR server, watch-only
      or answer/steer/stop per phone (2026-11-26, [phone.md](../product/phone.md))
- [x] **Remote control from the web app** (2026-11-26, [remote.md](../product/remote.md)): open NeuralGTR in any browser (computer, tablet or phone), go to
      **Code**, pick one of your computers and get the full Code workspace, driving the desktop app's agent host
      over the end-to-end encrypted relay. Replaces the separate phone page. Owner's decision (2026-11-26): the
      user chooses both settings, per device:
  - **Access:** **Full control** (start sessions and turns, approve, rewind, review, browse files),
    **Answer and steer** (today's phone level) or **Watch only**. Even with full control, computer access,
    turning the sandbox off and approving a project's hooks or MCP files stay in the desktop's native dialog.
  - **Pairing:** **Through your account** (the desktop signs in and is listed under **Code → Your computers**;
    a new browser is approved once on the desktop) or **QR code** (no account needed, paired as today).
  - [x] Access levels per device, chosen when pairing and changeable later; full control checked on the computer
    (context rebuilt, two allowlists for calls)
  - [x] The Code UI's desktop calls through one bridge, carried as protocol `call` messages; one workspace with a
    swappable connection (in the app, remote); `/pair` moves a full-control device to `/app/code`
  - [x] Pairing through your account: the computer list (**Code → Your computers**) and the first-time approval
    in a native dialog on the desktop (2026-11-26)
  - [x] Flag dropped: remote Code runs wherever the relay does (2026-11-26)
  - [x] Synced Code sessions (2026-12-07, [sync.md](../product/sync.md#code-sessions)): a signed-in browser's `/app/code`
    lists every computer's sessions instead of the page about Code; **Continue on …** pairs with the session's computer
    when it's on. Listing the computer in the account is on by default
  - [x] Sessions kept to their computer (2026-12-07, [desktop.md](../product/code.md#sessions-kept-to-this-computer)):
    per session, not synced and out of every paired device's reach
  - [x] A large workspace no longer stays on **Waiting for your computer**: the browser waits for the computer's
    answer instead of asking again every 4 seconds (2026-12-07)
- [ ] **Cloud coding:** the same Code workspace with a host in a hosted sandbox instead of your computer, joining
      the relay as one more computer (needs a sandbox provider and a GitHub App; cost note and cap per AGENTS.md) ([#51](https://github.com/NeuralGTR/NeuralGTR/issues/51))
  - [x] The provider interface and a fake provider for tests (2026-12-18, [cloud-coding.md](../product/cloud-coding.md#providers))
  - [x] A tools-only worker in the sandbox, joined over the relay; the model calls stay on your side (2026-12-18, `ngtr cloud-worker`)
  - [x] A broker that starts, stops and deletes sandboxes, with caps (2026-12-18)
  - [x] The Modal provider, sharing one monthly hosting budget with the hosted models, named in the Privacy Policy and
    Terms (2026-12-19, [cloud-coding.md](../product/cloud-coding.md#modal))
  - [ ] An opt-in **New cloud computer** screen in Code, behind a flag: built (2026-12-18, `NEURALGTR_CLOUD_CODING`); left:
    an `ngtr` release with the worker, the Modal settings, and the manual test run ([#71](https://github.com/NeuralGTR/NeuralGTR/issues/71))
  - [ ] Code sessions whose tools run on the cloud computer: **Local** / **Cloud** in the desktop app's message box,
    edits and sandboxed commands on the worker: built (2026-12-19, `NEURALGTR_CLOUD_SESSIONS`,
    [cloud-coding.md](../product/cloud-coding.md#sessions-on-the-cloud-computer)); left: an `ngtr` release with the new
    tools, a real run on Modal, and bubblewrap checked there ([#106](https://github.com/NeuralGTR/NeuralGTR/issues/106))
- [x] **Installable web app** (PWA) for the chats and Code (3aaaa9e, 2026-11-27)
- [x] **Plugins:** typed hook points in the loop (system prompt, before and after a tool, turn end) run in QuickJS,
      and UI plugins with themes and slots, approval-gated like hooks and MCP files are today
      ([desktop.md](../product/code.md#plugins), 2026-11-26)
  - [x] More hook points (`permission`, `modelRequest`, `sessionStart`) and plugins in `ngtr` (`ngtr plugins`,
    `--no-plugins`), 2026-11-26 ([desktop.md](../product/code.md#plugins))
- [x] **A browser extension** (NeuralGTR for Chrome, `extension/`): chats, Code and `ngtr` use your own browser,
      signed in, in a NeuralGTR tab group, asked per site in the extension's own window; `/browser` and plain asking
      (2026-11-26, [browser-extension.md](../product/browser-extension.md))
  - [ ] Publish it in the Chrome Web Store (store listing, privacy form; owner) ([#4](https://github.com/NeuralGTR/NeuralGTR/issues/4))
  - [x] **Extension v2: account sign-in, its own side-panel chat, a new look** (2026-11-26): sign in to your
        NeuralGTR account through `chrome.identity` (a bearer-only extension session), a chat in Chrome's side panel
        with your models and the browser tools on the page you're on, and popup and approval pages in the web app's
        look, light and dark ([Signing in](../product/browser-extension.md#signing-in),
        [The side-panel chat](../product/browser-extension.md#the-side-panel-chat))
  - [x] **Side-panel images, wait line, and the account knowing the extension** (2026-11-27): attach images (only
        models that read them are offered), screenshots go to models that see, "Starting the GPU…" as in the web app,
        the glow and cursor on strict pages too, and chats know whether the extension is signed in elsewhere
        ([The side-panel chat](../product/browser-extension.md#the-side-panel-chat))
  - [x] **The desktop app pairs with the extension through the account** (2026-11-28): signed in to the same account,
        they connect by themselves with no code (a per-account key from `GET /api/browser-link` in place of the code;
        [Through your account](../product/browser-extension.md#through-your-account))
  - [x] **Self-hosting without the hassle** (2026-11-30): the side panel offers NeuralGTR servers it finds in open
        tabs, connects as a guest where accounts are off or optional, shows a status dot with a plain-words connection
        check, reads NeuralGTR's own website pages, and tells you (and the model) why a tab can't be used
        ([Finding your NeuralGTR](../product/browser-extension.md#finding-your-neuralgtr),
        [Checking the connection](../product/browser-extension.md#checking-the-connection))
- [x] **Code mode:** the model writes a short script that calls several tools at once, run in QuickJS in the
      desktop app's agent host, instead of one tool call per step. Each call inside is still checked and approved
      on its own; off by default in Settings → Code ([desktop.md](../product/code.md#code-mode), 2026-11-26)
- [x] **Image and video generation tools** the agent and chats can call, with any provider that offers them
      (cost note and cap per AGENTS.md; 2026-11-27, [web.md](../product/web.md#image-and-video-generation),
      [desktop.md](../product/code.md#pictures-and-videos))
- [x] **A stronger review command:** `/review` takes a commit, branch or pull request as well as the working
      tree, and reads each changed file in full before judging (2026-11-26,
      [desktop.md](../product/code.md#skills-and-slash-commands))
- [x] **Usage limits per session:** a cap on tokens and cost for a turn or a session, shown before it is reached
      (2026-11-27, [desktop.md](../product/code.md#usage-limits))
- [x] **Managed policy** for teams: an admin-set file that fixes permission rules, providers and tools on
      every machine, which users can't loosen ([desktop.md](../product/code.md#managed-policy), 2026-11-26)
- [x] **Language-server diagnostics after edits** ([desktop.md](../product/code.md#diagnostics-after-edits), 2026-11-26)
- [ ] **Deeper tests** of the agent loop and tools: a test for every rule the loop and the tools must keep
      (started 2026-11-28: whole turns against providers' streams, cuts, stops, parallel calls and refused keys in
      `provider-replay.test.ts`, [agent-host.md](../product/agent-host.md#tests); the permission rules of every tool in every
      mode as one table in `tool-rules.test.ts`, 2026-12-18; compaction, subagents and plan and goal mode in replayed turns are next) ([#52](https://github.com/NeuralGTR/NeuralGTR/issues/52))

### Durable agent core and editor clients (2026-11-26)
The next layer for NeuralGTR Code: sessions that survive crashes, lower cost per turn, one local service every
client attaches to, and reach into editors. In rough order; each works with any model.

- [x] **Prompt caching:** Anthropic `cache_control` breakpoints on the system prompt, tools and newest message, and
      a stable `prompt_cache_key` for OpenAI, in chats and Code; the step-limit reply keeps its tool list (with tool
      choice off) so the cached prefix survives; cache reads priced at the cache-read price (2026-11-26,
      [providers.md](../product/providers.md#prompt-caching))
  - [x] Claude models on OpenRouter cache too: a top-level `cache_control` on their requests (2026-12-01)
  - [x] Keep the chat system prompt's minute-level time out of the cached prefix: it is a note on the newest message,
        so chats cache across turns too (2026-11-27, [web.md](../product/web.md#context))
- [x] **Durable sessions:** each Code session as an append-only event log (prompt, tool call recorded before it
      runs, result, reply) with the UI's state built from it, instead of rewriting the whole session file (2026-11-27,
      behind `NEURALGTR_SESSION_LOG=1` until it is the default, [agent-host.md](../product/agent-host.md#session-logs))
  - [x] Crash recovery: a turn interrupted by a crash or quit resumes on the next start, tool calls left running are
        marked stopped (never run twice), at most twice in a row; desktop app only (2026-11-26,
        [desktop.md](../product/code.md#after-a-crash))
  - [x] Replay and follow: a client reads a session's events after a given point, then follows live ones
    - [x] `ngtr log`: a saved session from a given message, then `--follow` for what it does live, from any `ngtr`
          (2026-11-27, [desktop.md](../product/code.md#ngtr)); the host's own replay from a `seq` already existed
    - [x] The same per session from the append-only event log: `ngtr log --follow` reads only the appended bytes (2026-11-27)
  - [x] Full-text search over sessions from an index kept beside the session files (SQLite FTS5 via `node:sqlite`), used
        by `search_sessions` in the desktop app and `ngtr` (2026-11-27, [desktop.md](../product/code.md#finding-past-work))
- [x] **Clear retry rules in the agent loop** ([desktop.md](../product/code.md#retries), 2026-11-27): jittered backoff with a fixed budget; a retry before any output keeps
      the same step, a stream cut after output keeps the partial reply and continues it, a context overflow
      compacts once and retries the step; every retry shown in the transcript
  - [x] Context overflow: checkpoint once and send the step again, fitted tighter (2026-11-26,
        [desktop.md](../product/code.md#tools))
  - [x] Jitter in `api-client.ts`'s backoff, and continuing a cut-off chat reply from where it stopped (followed on the
        server by byte offset) instead of sending it again (2026-11-27, [web.md](../product/web.md#retries)); Code's
        steps (no reply id) still send the step again
- [x] **Steer and queue:** a message sent during a turn either joins at the next safe point between tool rounds
      (steer, Enter) or waits until the turn ends (queue, Alt+Enter or the clock button), chosen per message (2026-11-26,
      [desktop.md](../product/code.md#steering))
  - [x] Queue from `ngtr` (Alt+Enter) and the phone page (the clock button) (2026-11-27)
**What's left (updated 2026-11-29):**

1. **Done 2026-11-29:** every check from AGENTS.md passed on the whole tree and everything is pushed (`bb28606`).
   CI on GitHub didn't run: the account's Actions billing is blocked. Fix billing (or make the repository public) and
   re-run CI.
2. **Done 2026-11-29:** the uncommitted work was checked and committed; the tree is clean.
3. **Dropped 2026-11-30 (GTR archived). Was: serve GTR v8:** upload the GGUF, deploy the candidate, run eval set v2 on base, v6 and v8, `neuralgtr gate`,
   then serve (steps under "Serve GTR v8" near the top of this file).
4. **Done 2026-11-29:** the docs the sessions left (`vscode/`, corporate networks, troubleshooting, phone notifications,
   provider replay tests and the new `ngtr` files in AGENTS.md, README.md and `docs/README.md`).
5. **Needs a person (can't be checked from here):**
   - `ngtr` in iTerm2 and Terminal.app. The headless check (pyte through a pseudo-terminal, light and dark, 80 and
     50 columns, a fake model; 2026-11-28) passed, but it only sees the colours `ngtr` sets, not the terminal's own.
     In each app, with a light and a dark profile, check:
     - the panels (`#2a2a2a` dark, `#f4f4f4` light) against the real background, the mode bars, the diff's green and
       red, and the `dark-contrast` / `light-contrast` themes from `/theme`;
     - keys: Ctrl+X then N, ← →, W (tabs), Ctrl+P, Shift+Tab, Alt+Enter, Alt+← →. Terminal.app sends Alt only with
       **Use Option as Meta key**; if that's needed, say so in desktop.md's key table;
     - Ctrl+V with a screenshot on the clipboard, and dragging an image file in;
     - Ctrl+G with `$EDITOR` set to `vim`, `nano` and `code --wait`; the screen should come back whole after;
     - wide characters lining up: `∑ₖ₌₁ⁿ`, the Mermaid arrows `─▼`, emoji in a tab title, CJK text;
     - `/diff` in a big repository: it reads at most 500 new files and 256 KB a file; check it stays quick.
   - The VS Code extension in real VS Code: `cd vscode && npm ci && npm run build && npx @vscode/vsce package
     --no-dependencies`, then `code --install-extension neuralgtr-vscode-0.1.0.vsix`. Check Cmd+Alt+G with no
     selection, one line and several lines; a second press adds to the open ngtr; a multi-root workspace gets one
     ngtr per folder; a file outside the folder shows the warning; a wrong `neuralgtr.ngtr.path` shows the install
     message; Windows (`ngtr.cmd` may need `neuralgtr.ngtr.path` set). It was only checked through its tests and
     `NGTR_PREFILL` in a pseudo-terminal. Before the Marketplace or Open VSX: a publisher account, an icon, and a store README
     (the licence is AGPL-3.0-only).
   - The new desktop UI in a rebuilt app (export/import buttons, references, the Help menu's troubleshooting
     items, phone notifications on a real phone). Rebuild with `NEURALGTR_ACCOUNT_SERVER` set.
   - Publish the Chrome extension (store listing, privacy form).
   - Troubleshooting in the real app: **Help → Troubleshooting** → Show Logs, Save Bug Report… (read the saved report
     for anything private: home folder, keys, e-mail addresses, titles with the box unticked), Profile the Agent
     Host… and Save Agent Host Memory…; only their parts were tested.
   - Phone notifications on a real phone: pair it, turn **Notifications** on (on iPhone add the page to the Home
     Screen first), close the page, and check one arrives when a session needs an answer and when it finishes;
     only tested end to end in Node.
   - Corporate networks on a real company network (its own CA, client certificates, a proxy with a password);
     only checked in tests.
6. **Gaps in committed work:**
   - The `ngtr` edit preview shows an empty last numbered row when a file ends with a newline.
   - `ngtr`'s MCP sign-ins sit in a mode-600 `<state>/mcp-auth.json`, not the keychain the desktop app uses
     (`desktop/src/code/mcp-auth.ts`).
   - `ngtr` tabs last one run (reopening starts with one tab; `ngtr -c` resumes only the last session), and `/diff`
     compares with `HEAD` only (no choice of branch or staged-only).
   - A web search key for `ngtr` and scheduled chats (no browser behind them): from the environment or the account.
   - Video input with the user's own providers (each has its own format).
   - `ngtr`'s attached and pasted images scaled down before sending, as the web app's already are.
   - Test infrastructure: fixtures recorded from the real providers (today's are hand-written to the documented
     formats; record with `web/scripts/record-provider.mts` and your own key, read the file, add the test),
     fixtures for the other kinds (DeepSeek, Gemini, xAI, Mistral, Groq), a replay through the real `/api/chat`
     route with its account and rate-limit checks, and stories for `ngtr`'s components.
   - Deeper tests (docs/product/agent-host.md#tests): a table of the tools' own rules (paths outside the project,
     the sandbox, permission rules, read-before-edit, long outputs and `read_output`), compaction in the middle of
     a replayed turn, subagents and `task` against replayed streams, plan and goal mode end to end, and a 429 with
     Retry-After (needs fake timers: the client waits for real).
7. **Not started, in rough order of value:**
   - One local agent service (below): the host as one long-lived service the window, `ngtr` and the extension
     attach to, with a typed client generated from the protocol.
   - Editor clients through ACP (Zed, JetBrains).
   - Coding agent in GitHub and GitLab (`ngtr github install`).
   - Code's UI and `ngtr` onto the message catalogs ([i18n.md](../product/i18n.md#migrated-areas)).
   - Deeper tests: a test for every rule the loop and tools keep.
   - Cloud coding (needs a sandbox provider and a GitHub App).
8. **Weekly update check:** last run 2026-12-07, due 2026-12-14 (ask the owner first, AGENTS.md).

- [ ] **One local agent service:** the agent host as one long-lived background service that the desktop window,
      `ngtr` and the browser extension all attach to (several clients may watch one session), with a typed client
      generated from the protocol instead of written by hand ([#53](https://github.com/NeuralGTR/NeuralGTR/issues/53))
- [x] **Editor clients** (2026-12-22): the Agent Client Protocol (ACP) with `ngtr acp`, so NeuralGTR Code runs inside
      editors that speak it (Zed, JetBrains), and a VS Code extension
      ([code.md](../product/code.md#in-your-editor-ngtr-acp)) ([#54](https://github.com/NeuralGTR/NeuralGTR/issues/54))
  - [x] A first VS Code extension before ACP: a key that opens `ngtr` in a split terminal and passes the open file
        or selection as `@path#L37-42` (e0d495e, 2026-11-28, [vscode.md](../product/vscode.md))
- [x] **One policy vocabulary:** managed policy, permission rules and saved approvals as one list of allow/deny
      statements (provider, tool, MCP server, skill, plugin, web search backend), last match wins, in the order
      project → user → team policy (2026-11-27, [desktop.md](../product/code.md#permission-rules))
- [x] **Instruction updates as deltas:** when AGENTS.md, a skill or an MCP server's instructions change during a
      session, the model gets a dated note of what changed instead of a silently different system prompt (2026-11-27,
      [desktop.md](../product/code.md#instruction-updates))
- [x] **More web search backends** with the user's own key (Exa, Tavily, Firecrawl, Parallel) next to SearXNG, in
      Settings → Tools → **Search with**, key kept in the browser (2026-11-27,
      [search.md](../product/search.md#search-backends))
  - [x] Brave Search, Serper, Jina, Linkup, Perplexity and Kagi too (2026-12-14)
  - [x] For `ngtr` and scheduled chats (no browser behind them): a key from the environment or the account (2026-12-12,
        [search.md](../product/search.md#search-backends))
  - [x] **Your own SearXNG** as a backend (an address instead of a key; one on this computer works in the desktop app
        and `ngtr`), and a failed search that says how to set search up where the server runs (2026-11-30,
        [search.md](../product/search.md#your-own-searxng))
  - [x] Web search that works in the desktop app with no setup, through the service's SearXNG, with a notice of where the
        search words go (2026-12-10, [search.md](../product/search.md#in-the-desktop-app)) ([#56](https://github.com/NeuralGTR/NeuralGTR/issues/56))
- [x] **An artifact tool** in Code: the agent publishes a file or page the user can open from the session
      (`show_artifact`, 2026-11-27, [desktop.md](../product/code.md#artifacts))
- [x] **A persistent terminal service:** terminals owned by a small native service that keeps real terminal state
      and survives app restarts (also closes the Windows terminal gap above): `ngtr-terminal` in Rust, a pseudo-terminal
      per project with its screen, so full-screen programs work in the panel (2026-11-27,
      [desktop.md](../product/code.md#terminal))
- [x] **`ngtr` for scripts and upkeep:**
  - [x] `--output-format json` / `stream-json` for `-p`, and `ngtr stats` (sessions, tool calls, the providers' own
        token counts kept on each reply, also in the Inspector) ([desktop.md](../product/code.md#ngtr), 2026-11-26)
  - [x] Cost in `ngtr stats`, from the catalog prices on the server's model list (2026-11-27)
  - [x] `ngtr upgrade` and `ngtr uninstall` (42c8b2a, `desktop/cli/upkeep.ts`, 2026-11-28)
- [x] **Attention:** a sound and a system notification when a session needs an answer or finishes, in the app and
      in `ngtr`, each switchable (2026-11-27, [desktop.md](../product/code.md#attention))
- [x] **Test infrastructure:** provider traffic replayed in tests through the real adapters (OpenAI-compatible,
      Anthropic, OpenRouter, llama-server; no network in CI) and full-flow simulations of the agent host with a
      client on the wire (2026-11-28, [agent-host.md](../product/agent-host.md#tests))
  - [ ] Stories for `ngtr`'s full-screen components ([#57](https://github.com/NeuralGTR/NeuralGTR/issues/57))
  - [ ] Fixtures recorded from the real providers with `web/scripts/record-provider.mts` (today's are written by
        hand to their documented formats) ([#58](https://github.com/NeuralGTR/NeuralGTR/issues/58))

### Agents, ngtr and remote machines (2026-11-27)
What NeuralGTR Code still lacks next to opencode, from a comparison of the two on 2026-11-27 (items already
listed above are left out). Roughly in order of value for the effort.

- [x] **Custom agents** (508e09e, 2026-11-28): `.neuralgtr/agents/<name>.md` (and `~/.neuralgtr/agents/`), each with its own system
      prompt, model, permission rules, step limit and mode (main agent, subagent or both). The main agent picks
      subagents by their description, and a permission rule says which ones it may start. Built-ins stay as they
      are (read-only and editing subagents, plan mode) and can be changed by a file of the same name.
  - [x] A model per subagent (a cheaper one for searching), the parent's when none is set
  - [x] Continue a subagent: `task` returns its id, and a later call with that id sends it more work with its context
  - [x] The agent and variant pickers at 375 px (2026-11-28): both native selects, so no clipped menus; the composer's
        right-hand group overflowed the row by 8 px (more while a turn runs) and is now capped, the model's name
        truncating instead. Measured with the app's classes in the browser, since the web app has no Code workspace;
        not looked at in the desktop app's own window
  - [x] An IPC test that `code:task-worktree` refuses a branch that isn't `ngtr/task-…`, from the window and the agent
        host (`desktop/src/code/host.test.ts`, the new IPC harness for `host.ts`)
- [x] **Richer custom commands** (4677519, 2026-11-28; desktop, the page and `ngtr`): `$1`, `$2`, … for separate arguments (quotes group words, the last takes the
      rest), `` !`command` `` blocks whose output goes into the prompt (run like the agent's commands, in the
      sandbox when it is on; arguments never inside them unquoted), and front matter `agent:`, `model:` and
      `subagent: true` (run as a background helper that reports back)
  - [x] `ngtr` runs custom commands through `code:command-run` (2026-11-28): `$1`, blocks (yours; a project's are
        refused, as `ngtr` has no approval dialog) and the front matter sent as the turn's `run`; web's old `fillCommand` is
        gone. (Its call, and `/plugins`'s, also lacked the project id, which `local-calls.ts` refuses, so both had
        silently failed.)
  - [x] An IPC test that `code:command-run` asks before a project's block runs, runs nothing on a no, and keeps
        "Don't run" until the file changes (`host.test.ts`)
  - [ ] Left: the Windows quoting of arguments inside a block (`shellQuote` in `desktop/src/code/skills.ts`: `"…"`,
        refusing `"`, `%`, `!` and newlines, trailing backslashes doubled since 2026-11-28) has only unit tests (a table
        of cmd.exe and MSVCRT cases; the POSIX side round-trips through real bash). Try it on a real Windows machine:
        it can't be run here ([#49](https://github.com/NeuralGTR/NeuralGTR/issues/49))
- [x] **A real shell parser for permission rules** (4683834, 2026-11-27): split commands into their subcommands and `cd` targets with a
      parser for Bash, Zsh, sh and PowerShell instead of the regex in `web/src/lib/agent/policy.ts`; a command it
      can't read (`eval`, broken quoting, heredocs it doesn't follow) is asked about, or refused when a deny rule
      applies (fails closed)
- [x] **Model variants** (508e09e, 2026-11-28): named presets of a model's settings (`fast`: low effort; `deep`: high effort and a
      bigger reply), picked per session, command or agent (`model#deep`) and in `ngtr --model`
  - [x] `ngtr --model id#variant` (and `-p --model`, 2026-11-28): split with `splitModel`, the plain id matched as
        before and the session's `variant` set (`session.set` for `--session`/`-c`); an unknown variant is refused
        (`pickModel` in `desktop/cli/sessions.ts`)
- [x] **Cache warming,** off by default (d1051d5): a keep-alive request just before the provider's prompt cache runs out
      (90% of its lifetime), for at most 30 minutes after the last real request, never while a request runs,
      stopped after a cache miss; reply thrown away, nothing added to the session. Cost note and cap per AGENTS.md
- [x] **MCP tools through Code mode** (4edaadc, 2026-11-28): with Code mode on, a server's tools sit under its namespace in `run_script`
      instead of every definition going with every request (a setting per server lists them directly); also the
      session id in MCP `_meta` for the server's own logs
- [x] **References** (2026-11-28): named folders and git repositories outside the project (`docs: ../product-docs`,
      `effect: Effect-TS/effect`), cloned and refreshed once a day in the app's data folder, read-only, listed to the
      agent with a line on when to use each, and attachable in the composer by name (`@docs`;
      [desktop.md](../product/code.md#references), a41eb02). What's left is under "Still open" above
      (code-extensions)
- [x] **Session and worktree tools for the agent** (0c86618, 2026-11-28): rename its session, make, list and remove a worktree (removing
      one asked like an edit), move the session into one
  - [x] IPC tests for `code:agent-worktree-create`, `-list` and `-remove` (2026-11-28, `desktop/src/code/host.test.ts`,
        real git): remove refuses another project's worktree, a subagent's or helper's branch, the session's own
        worktree and one another session is in
- [x] **More in the agent browser:** network requests and responses, performance traces, heap inspection and
      Lighthouse-style audits, next to today's console (e675644)
  - [x] A page snapshot (the accessibility tree) and running a script in the page, on local pages (2026-12-26,
        [code.md](../product/code.md#developer-tools-in-the-agent-browser))
- [x] **Skill catalogs** (c5eeb51, 2026-11-28): a URL with a versioned `index.json` that a team publishes skills from, downloaded into
      the skills folder and refreshed when the version changes (approval-gated like other files that run)
- [x] **Team settings from a URL** (8a92cb9, 2026-11-28): managed policy fetched from the organization's `.well-known` address, the
      last copy kept for when it is unreachable, next to the file on each machine
- [x] **Code session export and import** (2026-11-28) as JSON, with an option that removes secrets, file contents and paths
      before sharing (`web/src/lib/agent/session-export.ts`; Inspector **Export session** / **Export to share**, project
      menu **Import a session…**)
  - [x] In a worktree session **Export to share** replaces both the worktree's folder and the project's (2026-11-28;
        the Inspector had only the worktree's)
  - [ ] Left: try **Export session**, **Export to share** and **Import a session…** in the desktop app's window, also
        at 375 px. Not done: the web app has no Code workspace to click, and rebuilding the desktop app needs the account
        service address (desktop/AGENTS.md); only the unit tests ran ([#50](https://github.com/NeuralGTR/NeuralGTR/issues/50))
  - [x] One format (2026-11-28): `ngtr session export [--strip]` writes `neuralgtr-code-session/v1` and
        `ngtr session import` reads it through the app's `importSession`, plus `ngtr`'s older files; tested both ways
        (`desktop/cli/sessions.test.ts`)
- [x] **`ngtr` composer:** `@file` with line ranges (`@src/a.ts#20-45`) and completion, `!` shell mode (output
      stays in the session), editing the prompt in `$VISUAL` / `$EDITOR`, pasted images (42c8b2a, 9a94ce2,
      2026-11-28, [desktop.md](../product/code.md#the-full-screen-interface))
- [x] **`ngtr` commands:** `/undo` and `/redo` (the host's rewind), `/btw`, `/sessions` (pick and switch), a
      command palette (Ctrl+P) (34a9336, 2026-11-28, [desktop.md](../product/code.md#the-full-screen-interface))
- [x] **`ngtr` display:** tabs for several sessions, keybinds of your own with a leader key, themes, a diff
      viewer with a file tree, Mermaid diagrams and LaTeX drawn as text, Markdown that stays well-formed while it
      streams, and what's new shown once after an update (f0abc4e, e42aa2f, 8c36096, 2026-11-28,
      [desktop.md](../product/code.md#themes-and-keybinds))
- [x] **`ngtr` for scripts, more:** `--file` (attach files), `--session <id>`, `--agent`, `--archived` (kept out of
      lists) for `-p`; `ngtr session list|delete|export|import`, `ngtr mcp add|auth|logout`, `ngtr models`,
      `ngtr reload` and `ngtr debug config|paths|heap-dump` (42c8b2a, 5bd113a; `--agent` 2026-12-12)
- [x] **`ngtr` without a NeuralGTR server:** provider keys from the environment (`--standalone`), so it runs in CI
      with the user's own key (42c8b2a, 2026-11-28, [desktop.md](../product/code.md#without-a-neuralgtr-server))
- [ ] **Coding agent in GitHub and GitLab:** `/ngtr fix this` in an issue or pull request comment runs `ngtr` on
      the repository's own Actions runner with the user's key, on a new branch, and opens a pull request; set up
      with `ngtr github install` (a workflow file and secrets). Needs no sandbox provider, unlike
      [cloud coding](#next-neuralgtr-code-see-desktopmd) ([#60](https://github.com/NeuralGTR/NeuralGTR/issues/60))
- [x] **Projects on other machines** (2026-12-22): open a project over SSH (the agent host runs on the server) and in a
      WSL distro on Windows, in the desktop app and `ngtr`
      ([remote.md](../product/remote.md#projects-over-ssh-and-in-wsl)) ([#61](https://github.com/NeuralGTR/NeuralGTR/issues/61))
- [x] **A headless agent host with the web app in front** (2026-12-06, done 2026-12-22,
      [remote.md](../product/remote.md#a-server-ngtr-serve)): `ngtr serve` runs the agent host on a server
      or a computer without a window, and the web app's Code view connects to it (signed in, never open to the network
      without a key) ([#62](https://github.com/NeuralGTR/NeuralGTR/issues/62))
- [x] **Share a Code session as a link** (2026-12-06, done 2026-12-11): **Export to share**'s stripped session published as a
      read-only link through the account's [sharing](../product/sharing.md#code-session-links), with the same removal of secrets, file
      contents and paths; which files each edit changed, the changed lines only when chosen; **Share link…** in the
      Inspector and `ngtr session share` ([#63](https://github.com/NeuralGTR/NeuralGTR/issues/63))
- [x] **Push notifications to a paired phone,** encrypted for that phone, when a session needs an answer or finishes
      (2026-11-28, standard Web Push with a VAPID key per pairing, no accounts or env vars;
      [phone.md](../product/phone.md#notifications))
- [x] **Corporate networks:** proxy settings, extra certificate authorities (antivirus and HTTPS inspection) and
      client certificates, for the desktop app, its agent host and `ngtr` (d94122a, restored in 311f4da;
      docs/operations/corporate-networks.md)
- [x] **Troubleshooting:** a doc and commands for logs, the agent host's state, heap and CPU profiles, and what to
      attach to a bug report (nothing private by default) (8286d2c, [troubleshooting.md](../operations/troubleshooting.md), 2026-11-28)
- [x] **Git and developer tools** (2026-12-12, [desktop.md](../product/code.md#git)): `git_blame`; `git_commit` with
      paths commits only those files and says what to do when a commit hook fails; `git_status` names a merge's or
      rebase's conflicts and how to finish it; force pushes, `reset --hard`, rebases, `--amend`, `--no-verify` and other
      history rewrites asked every time in every mode ([always asked](../product/code.md#git-commands-that-are-always-asked));
      the project's own test, lint and build commands in the prompt ([project checks](../product/code.md#project-checks));
      `glob` and the fallback `grep` respect `.gitignore`; `/fix-ci` and `/resolve-conflicts`
  - [ ] Stage, unstage and commit single files or hunks from the Changes view and `ngtr`'s `/diff` ([#86](https://github.com/NeuralGTR/NeuralGTR/issues/86))
  - [ ] Open `path:line` from replies and diffs in your editor, also from `ngtr` in VS Code ([#87](https://github.com/NeuralGTR/NeuralGTR/issues/87))
  - [ ] Project checks for monorepo subfolders and from CI workflows ([#88](https://github.com/NeuralGTR/NeuralGTR/issues/88))
  - [x] Redo after a rewind in the desktop app, shared with `ngtr`'s `/redo` (one host command; docs/product/code.md#rewind; [#91](https://github.com/NeuralGTR/NeuralGTR/issues/91))
  - [x] Plugins installed from npm at an exact version or a Git repository at a pinned commit, updated and removed on
        request, with `/` commands and sandboxed panels (2026-12-22, [code.md](../product/code.md#installing-plugins)) ([#99](https://github.com/NeuralGTR/NeuralGTR/issues/99))
  - [ ] Publish an artifact to your own host (S3, Cloudflare, Vercel) through a plugin, asked every time ([#102](https://github.com/NeuralGTR/NeuralGTR/issues/102))
  - [ ] OpenTelemetry export of sessions to your own collector, off by default ([#100](https://github.com/NeuralGTR/NeuralGTR/issues/100))
- [x] **Found missing next to OpenCode** (2026-12-21): ripgrep in every package ([Search](../product/code.md#search)); a
      thinking model's reasoning kept between tool steps ([providers.md](../product/providers.md#reasoning-between-tool-steps));
      MCP servers reconnected when they are gone; `read_file` opens
      [pictures and PDFs](../product/code.md#pictures-and-pdfs); old pictures left out of
      [long sessions](../product/code.md#pictures-in-a-long-session); [secrets](../product/code.md#secrets) typed into a masked
      box the model never sees; `/compact`, and earlier summaries on very large windows
      ([Compaction](../product/code.md#compaction)); [automations that run a command](../product/code.md#automations-that-run-a-command)
- [x] **The desktop app as a full workspace** (2026-12-22)
  - [x] A built-in browser: websites with tabs and a saved profile, the agent on websites with per-site approval, sign-in
        import and unpacked extensions ([code.md](../product/code.md#the-agent-browser))
  - [x] Session tabs, and several windows for Code ([code.md](../product/code.md#session-tabs),
        [desktop.md](../product/desktop.md#windows))
  - [x] Built-in themes and shortcuts you can change ([web.md](../product/web.md#themes))
  - [x] File previews in Code (PDF, Word, Excel, PowerPoint, pictures, Markdown, text), and voice input in Code
        ([code.md](../product/code.md#file-previews))
- [x] **More for the agent** (2026-12-22)
  - [x] Subagents of subagents, two levels deep, with shared limits and a live tree
        ([code.md](../product/code.md#subagents-of-subagents))
  - [x] Automations on a cron schedule, with a script, or started by an MCP server ([code.md](../product/code.md#automations))
  - [x] Skills from MCP servers, and MCP apps (off by default) ([code.md](../product/code.md#mcp-apps))
  - [x] An SDK for `ngtr serve` in `sdk/`, not published yet ([agent-host.md](../product/agent-host.md#for-your-own-programs))
- [x] **Long sessions and local models without the waits** (2026-12-21): a full context is summarized and the
      conversation goes on ([Compaction](../product/code.md#compaction)); a loaded local model stays ready between
      messages ([Loading and unloading](../product/local-models.md#loading-and-unloading)); pictures named in the text
      ([Images in a message](../product/web.md#images-in-a-message)); **Running now** and what fills the context in the
      Inspector ([Inspector](../product/code.md#inspector)); Code mode and connectors in chats on by default
- [x] **The account's switches in the browser too** (2026-12-21): providers, sync, scheduled chats and shared chats, each
      turned off per browser and refused by the server ([accounts.md](../product/accounts.md#through-your-account));
      shared projects reach the account from the desktop app

## Next: the desktop app in Rust (see desktop-core.md)
The desktop app left Electron for Rust and our own interface framework
([decision](decisions.md#2026-12-22-the-desktop-app-leaves-electron-for-rust)): 0.7.0 came out on 2026-12-30 with both apps and is the
Electron one's last version ([what became of it](../product/desktop.md#the-electron-app)). "The native app" below is today's
desktop app. How the switch went: [desktop-switch.md](../product/desktop-switch.md). In order:
- [x] **The core** (2026-12-22): the protocol client, the host process, session and text models, checked against
      recordings of the TypeScript code; `ngtr-follow` follows a real session ([desktop-core.md](../product/desktop-core.md))
- [ ] **The framework:** windows, text, input, accessibility and use without a screen on macOS, Windows and Linux first,
      then iOS and Android; in its own repository, [Everglass](https://github.com/NeuralGTR/everglass)
- [x] **A host program for the app** (2026-12-22): the main process's own code without Electron: projects, models, settings,
      tools and the server behind one process, which asks the Rust app for native dialogs, the keychain and the screen
      ([desktop-core.md](../product/desktop-core.md#the-app-host))
- [ ] **The app's answers:** trying screen control on a real screen on each system (dialogs, notifications, links,
      the keychain, staying awake, opening files, reading the clipboard, screen pictures, the glow and the setup for macOS's
      permissions are written)
- [x] **Our own Node runtime** (2026-12-22) in every package, pinned by version and SHA-256, and part of the weekly update check
      ([desktop-core.md](../product/desktop-core.md#packages))
- [x] **A first Code window** (2026-12-22): sessions, transcript, composer, approvals, plans and diffs, on the real host
      ([desktop-core.md](../product/desktop-core.md#the-window))
- [x] **Attachments in the Code window** (2026-12-22): picked, dropped and pasted, read by the web app's own code
      ([desktop-core.md](../product/desktop-core.md#attachments))
- [x] **The terminal in the Code window** (2026-12-22): the same shell as in the Electron app, with full-screen programs
      ([desktop-core.md](../product/desktop-core.md#the-terminal))
- [x] **Sessions as tabs, and the sidebar and header of the Code window as the web app has them** (2026-12-22)
      ([desktop-core.md](../product/desktop-core.md#sessions-and-tabs))
- [x] **The Code window's transcript as the web app has it** (2026-12-22): cards, files of each turn, approvals in place, rewinding
      ([desktop-core.md](../product/desktop-core.md#the-transcript))
- [x] **The Code window's message field as the web app has it** (2026-12-22): its row, model names, and messages for later, the context meter, the goal,
      subagents and a change of model
- [x] **The Code window's worktree menu** (2026-12-22): how far the branch is, merging and removing
- [x] **The Code window's automations** (2026-12-22): the list, their runs, and the form
- [x] **The Code window's Skills tab** (2026-12-22): the list with its switches, and the form
      ([desktop-core.md](../product/desktop-core.md#the-message-field))
- [x] **The Inspector's overview, files and changes in the Code window** (2026-12-22): status, permissions, project, figures,
      checkpoints, the project's files, diffs, committing and undoing
      ([desktop-core.md](../product/desktop-core.md#the-inspector))
- [ ] **The rest of the Code window:** the small differences listed under
      each part ([desktop-core.md](../product/desktop-core.md#the-window)); file previews, and diagrams on Linux except on
      Wayland, are done
- [ ] **The rest of the app:** chats, local models, Settings, sign-in, sync, the welcome, every language from the same catalogs
  - [x] **What's behind chats, settings and the account** (2026-12-22): the web app's own code runs in a thread for the app's
        host, with typed messages for the window ([desktop-core.md](../product/desktop-core.md#chats-settings-and-accounts))
  - [x] That thread is opened by the host and bundled with it
  - [x] The chat screen (2026-12-22), shown once the host opens the chats ([desktop-core.md](../product/desktop-core.md#the-chats))
  - [x] Settings: General, Appearance, Responses, Tools, Memory and Your data (2026-12-22;
        [desktop-core.md](../product/desktop-core.md#settings))
  - [x] Settings → Models: your own API keys, the helper model, spending limits and options per model (2026-12-22)
  - [x] Signing in and the account at the foot of the sidebar (2026-12-22; [desktop-core.md](../product/desktop-core.md#signing-in))
  - [ ] The other screens, area by area ([the list](#every-screen-outside-code))
  - [x] Python in chats, in a locked-down page of the system's web view
  - [x] Connected computers' models (Local Anywhere)
  - [x] The chats an Electron install already has: 0.7.0 brought them over; later versions don't
- [ ] **The built-in browser** in the native app ([desktop-core.md](../product/desktop-core.md#the-built-in-browser))
  - [x] The user's own servers and the project's pages, in the web app's panel (2026-12-25)
  - [x] Websites and the agent's tools, built (2026-12-25)
  - [x] The agent's tools on the user's own servers and the project's pages, on (2026-12-29)
  - [x] The proof that websites reach nothing on the computer or its network, on macOS, Windows and Linux, and the security review (2026-12-25)
  - [x] Websites' cookies outlive a restart, sealed with a key from the keychain, with Chromium (2026-12-26)
  - [x] What websites store besides cookies (`localStorage`, databases) is kept the same way (2026-12-29), also what a site stored right before it was left ([#109](https://github.com/NeuralGTR/NeuralGTR/issues/109))
  - [x] The engine ends quickly on Windows each time, and by itself ([#111](https://github.com/NeuralGTR/NeuralGTR/issues/111))
  - [x] The app's own pages (diagrams, previews, Python) in the engine, for windows without a web view: the engine's part (2026-12-28), and on by itself on Wayland without X11 (2026-12-29)
  - [x] One switch for each system in the app, and real websites tried on macOS (2026-12-26)
  - [x] Websites turned on, on macOS, Windows and Linux (2026-12-29), in 0.7.0. What is still open is listed under each system
        ([security.md](../operations/security.md#websites-in-the-native-app))
  - [x] Sign-in windows of websites, and clearing what they keep (2026-12-25)
  - [x] Importing sign-ins (2026-12-25)
  - [ ] Chromium instead of the system's web view, in a program of its own that is fetched on first use, on macOS, then Windows and Linux
        ([decisions.md](decisions.md#2026-12-25-the-native-apps-browser-moves-to-chromium))
    - [x] The engine on macOS with Apple silicon, its refusals and the proof for websites (2026-12-25;
          [desktop-core.md](../product/desktop-core.md#the-browser-engine))
    - [x] Its rules, a person's mouse and keys in it, and the host's side of its pages (2026-12-25)
    - [x] Its pages in the app's window with plain pixels, for apps from source (`--engine`; 2026-12-26)
    - [x] The engine on Linux and Windows, on x64 and ARM: its own tests and the proof for websites pass in CI (2026-12-27)
          ([desktop-core.md](../product/desktop-core.md#the-engine-on-linux-and-windows))
    - [x] The engine on Macs with Intel: all its tests and both proofs pass in CI (2026-12-29; [desktop-core.md](../product/desktop-core.md#the-engine-on-macs-with-intel))
    - [ ] MP4 videos on every system, with Chromium builds of our own. Linux, Windows and Macs with Apple silicon have ours, where the system decodes them (on Windows on ARM still Chromium itself). Macs with Intel follow when theirs is built and tried ([chromium-updates.md](../operations/chromium-updates.md#how-long-it-takes))
    - [x] How we learn of Chromium's security releases, and the way of one into the app, written (2026-12-27; [chromium-updates.md](../operations/chromium-updates.md))
    - [x] Chromium 160 as a beta, as 158 gets no fixes any more (2026-12-29)
    - [ ] Its stable build, and that way gone through once with it
    - [x] The daily schedule of `chromium-news.yml`, which also says each time that a beta is pinned (2026-12-29)
    - [ ] Memory shared with the graphics card for them
    - [x] Fetched on first use, checked at each start, switched off (2026-12-26; [desktop-core.md](../product/desktop-core.md#fetching-the-engine))
    - [ ] Before it is fetched for everyone: where the files are served from, the Privacy Policy, notarizing on macOS and signing on Windows, a trial on Windows and Linux
    - [x] In the app's packages, checked at each start: it started from a package of every system in CI (2026-12-29; [desktop-core.md](../product/desktop-core.md#the-engine-in-the-package))
    - [ ] The same in packages signed with a developer's signature
    - [x] What macOS lets the engine do in the app's name (microphone, screen, accessibility): what the app may (2026-12-26)
    - [x] On macOS the system lets the engine connect to the proxy only (2026-12-26)
    - [x] The same on Linux (2026-12-29). Windows has no such lock in the first version ([decision](decisions.md#2026-12-29-websites-on-windows-without-a-lock-of-our-own))
    - [ ] The user's files out of reach of the engine's main process
  - [x] The agent's console, network and performance tools, with Chromium: only in tabs it uses, without secrets (2026-12-26)
  - [ ] Extensions, with Chromium: only behind a lock of the system's, as the background of one gets past the proxy without it. On macOS it is built, the app's side too, and off (2026-12-28). Open: the first run of the lock on Linux, and one for Windows, whose trial is written
        ([engine-extensions.md](../product/engine-extensions.md))
  - [x] MP4 videos (H.264 and AAC) on Macs with Apple silicon, with our own build of Chromium 158 (2026-12-26). With 160 too
  - [x] Downloads of websites, with Chromium: held until the user says yes (2026-12-26)
  - [x] Permissions of websites, with Chromium: the microphone and the clipboard, asked for by the app (2026-12-26)
  - [x] Websites that ask for a name and a password themselves, and no way past a bad certificate, with Chromium (2026-12-26)
  - [x] Certificates that the user, a company or a developer added or distrusted on macOS, with Chromium, read by the app outside the engine's lock (2026-12-26)
  - [x] Their notifications, the place, and the clipboard on Linux, asked for by the app (2026-12-28)
  - [x] What websites play on Linux, where the engine reaches no sound service: the engine hands it to the app, which plays it (2026-12-29) and leaves out what came too late (2026-12-30)
  - [ ] A yes to the microphone, a place and a notification tried in a package, on each system
- [ ] **The system around it:**
  - [x] Packages for macOS, Windows and Linux, one running copy, and updates that verify what they install (2026-12-22;
        [desktop-core.md](../product/desktop-core.md#packages))
  - [x] The update key and a served feed, signed and notarized Mac packages and the Linux repositories, with 0.7.0 (2026-12-30); Homebrew and
        winget get each release that is published
  - [ ] Signed Windows packages ([desktop.md](../product/desktop.md#signing-on-windows)) and the Linux stores ([#5](https://github.com/NeuralGTR/NeuralGTR/issues/5))
  - [x] Carrying an Electron install over: Code's projects, sessions, checkpoints and automations (2026-12-23). This and
        the next two were in 0.7.0 only: the code left with the Electron app ([desktop.md](../product/desktop.md#the-electron-app))
  - [x] Carrying an Electron install over: chats, projects, memories, knowledge bases and settings, on since 2026-12-27;
        the trial with a large install, copies that break off and the way back passed
        in CI on macOS, Windows and Linux (2026-12-28)
  - [x] Carrying an Electron install over: downloaded local models and the user's own on top of them, as the same files
        (2026-12-27; [desktop.md](../product/desktop.md#the-electron-app))
  - [x] Each package used in CI as a person would, from the first start to uninstalling, on each system (2026-12-31; [desktop-core.md](../product/desktop-core.md#using-a-package))
  - [x] Keys typed in the Electron app are typed again on every system; the native app lists them (2026-12-24;
        [decision](decisions.md#2026-12-24-the-electron-app-hands-its-data-over-without-keys))
  - [x] A Mac package runs only the host it was built with (2026-12-24; [desktop-core.md](../product/desktop-core.md#only-its-own-host))
  - [x] Menus, tray, going on without the window, and coming to the front on a second start (2026-12-23;
        [desktop-core.md](../product/desktop-core.md#menus-and-the-tray))
- [x] **The switch** (2026-12-30): the native app came out as NeuralGTR, for everyone and without a beta
      ([decision](decisions.md#2026-12-26-the-native-app-becomes-neuralgtr-without-a-beta))
- [ ] **Parity:** what [the checklist](../product/desktop-parity.md) still names as missing or untried
- [x] **Electron removed** (2026-12-31; [decision](decisions.md#2026-12-31-the-electron-app-is-removed))
- [x] **The old desktop screens removed from the website's code** (2026-12-31): the browser app has its own screens and those
      of a paired computer's Code; the desktop app's are in Rust only ([decision](decisions.md#2026-12-31-the-old-desktop-screens-leave-the-websites-code))
- [x] Sooner, in the Electron app: leave the prerendered website and docs pages (about 290 MB) out of the desktop build

### Every screen outside Code
What the Electron app had, and where today's app is (listed 2026-12-22). What is missing in all of it, Code included, is in [the checklist](../product/desktop-parity.md). **Behind**: the app's host answers it and a typed
message exists, or it is a call of the main process the window can already make. **Screen**: it is drawn in the native window.

| Area | What it has | Behind | Screen |
| --- | --- | --- | --- |
| **Sidebar** | New chat, search, pinned, projects, chats by day, rename, pin, move, export, share, delete, drag into projects and Pinned, account menu | Yes | Yes |
| **Chat** | Messages, streaming, thinking, tool runs in one line, search sources, stop, regenerate (with another model), continue, edit, versions, copy, quotes, long messages folded, memory changes | Yes | Yes |
| **Continue in Code** | A chat's task handed to a Code session, from its menu or by the model | Yes | Yes |
| **Side questions** | Asking beside a Code session, about selected lines of a diff or with `/btw` | Yes | Yes |
| **Answers drawn** | Tables, charts, diagrams, callouts, choices, quizzes, flashcards, HTML and SVG previews, formulas, MCP pages, pictures and videos made | The text and files | Yes |
| **Composer** | Text, files, folders, pictures, paste and drop, model picker, Think, Search, Research, skills, knowledge, private chat, queue, context meter, cost, spending limit, model-switch note, place question | Yes | Yes |
| **Canvas** | A document beside the chat: edit, ask for a change, undo, copy, download, preview | Yes | Yes |
| **Python in chats** | Runs in the page, from a CDN | The setting; the window runs it | Yes |
| **Voice** | Dictation, read aloud, voice mode, realtime voice | Yes | Yes |
| **Projects** | Page with chats, Code sessions, instructions, files, knowledge, memories; icon and color; sharing | Yes | Yes |
| **Scheduled chats** | List, new, pause, run now, delete | Yes | Yes |
| **Sharing** | Members, link, invite, leave, report | Yes | Yes |
| **Settings: General** | Language, tips, keep awake, location, model server, reset | Yes | Yes, without finding the place |
| **Settings: Appearance** | Theme, built-in themes, plugins' themes | Yes | Yes |
| **Settings: Models** | Local models (search, recommended, download, import, own models, load, try, local API, launch tools), providers, ChatGPT plan, shared models, presets, helper model, options per model, setup file | Yes | Local models (without trying one that speaks or transcribes), Local Anywhere, providers, the ChatGPT plan, shared models, your other computers, presets, helper model, options per model and spending limits |
| **Settings: Replies and Tools** | Instructions, send key, temperature, reply length, web search, search engine, citations, visuals, Python, tool rounds, computer access, screen control, remembered answers | Yes | Yes |
| **Settings: Connectors** | Your connectors, where each is kept, signing in, the directory, a server of your own | Yes | Yes |
| **Settings: Skills** | Your skills, the built-in ones, the form with the model's help, catalogs | Yes | Yes |
| **Settings: Code** | Code's settings, permission rules, MCP servers, hooks, plugins, the browser extension, phones, other editors | Yes | Yes |
| **Settings: Browser** | The built-in browser's profile and what it remembers | Yes | Yes, where websites open |
| **Settings: Memory and Knowledge** | Memories by category and project, pin, where they are kept; bases with files and links, sync, export and import | Yes | Yes |
| **Settings: Shortcuts** | Every shortcut, with the user's own keys | Yes | Yes |
| **Settings: Account** | Profile, password, passkeys, two-step codes, devices, usage, export, deleting it | Yes | Yes; adding a passkey and Google happen in the browser, as they did there |
| **Settings: Data** | What goes through the account, sync, backup and import, delete all chats, analytics | Yes | Yes |
| **Settings: About** | Version, updates, what's new, devices | Yes | Yes |
| **Signing in** | Through the browser, waiting, cancel, sign out, another server | Yes | Yes |
| **Other computers** | Local Anywhere: their models here, and this one's there | Yes | Yes, in Settings: Models |
| **First start and notes** | Welcome, one-click local setup, tips, what's new, announcement, donate (the update banner is for browser tabs) | Yes | Yes |
| **System** | Menus with the user's own keys, tray, several windows | Yes | Yes |

## To check later (not scheduled)
- [x] **Hardcoded English and other hardcoding** (owner, 2026-11-24): audited 2026-12-11, the list is in
      [#64](https://github.com/NeuralGTR/NeuralGTR/issues/64). UI text and a second language were already tracked
      (#29 to #33); the archived GTR code's English lists stay as they are. What's left, by priority:
  - [ ] Load Pyodide, Mermaid and the voice models from a configurable address, not only jsDelivr: the libraries and
        Silero's model follow `NEURALGTR_CDN_URL` (2026-12-12, [hosting.md](../operations/hosting.md#web-app-settings-for-hosting));
        Kokoro's and Whisper's model files still come from Hugging Face ([#75](https://github.com/NeuralGTR/NeuralGTR/issues/75))
  - [x] Honour `HF_ENDPOINT` for local-model downloads and search ([#76](https://github.com/NeuralGTR/NeuralGTR/issues/76))
  - [x] Auto search, location and visual-answer rules for languages other than English ([#77](https://github.com/NeuralGTR/NeuralGTR/issues/77))
  - [x] Memory hints for languages other than English ([#78](https://github.com/NeuralGTR/NeuralGTR/issues/78))
  - [x] Thinking written into the reply detected in other languages ([#79](https://github.com/NeuralGTR/NeuralGTR/issues/79))
  - [x] The cited-answer name check's words and ordinals for other languages ([#80](https://github.com/NeuralGTR/NeuralGTR/issues/80))
  - [x] Numbers and dates on screen through the app's formatter ([#81](https://github.com/NeuralGTR/NeuralGTR/issues/81))
  - [x] Realtime voice's model and transcription model as options ([#82](https://github.com/NeuralGTR/NeuralGTR/issues/82))

## Archived: the GTR models
Kept as a record (2026-11-30, [decision](decisions.md#2026-11-30-the-gtr-models-are-archived)); not planned work, and their open items are dropped.

### gtr-1-nano
- [x] Architecture, tokenizer, data pipeline, training loop, SFT, CLI, API, tests
- [x] Smoke run end to end on the M4 (prepare → train → SFT → chat/API)
- [x] CSAM filter in SFT data (`involves_minor_sexual`, always on)
- [ ] ~~CSAM filter in pretraining data and a serving-time block~~ dropped (GTR archived, 2026-11-30)
- [x] Line-buffered CLI output so redirected logs update live
- [ ] ~~MPS throughput: profile attention/LM-head on MPS (currently ~24K tok/s)~~ dropped (GTR archived, 2026-11-30)
- [x] Full 5M pretraining run on the M4 (val loss 3.87, ~24K tok/s; see training.md)
- [x] SFT run (val loss 2.40); output follows the chat format but has little real knowledge, as expected at 5M
- [x] Identity conversations in SFT data (model answers "I'm GTR, made by NeuralGTR")
- [ ] ~~Larger/more varied chat data so SFT can run longer without overfitting~~ dropped (GTR archived, 2026-11-30)

### gtr-1-mini
- [x] Kaggle 2x T4 config + time-limited runs (`--max-hours`, docs/compute/kaggle.md)
- [ ] ~~Pretrain + SFT gtr-1-mini on Kaggle (free quota)~~ dropped (GTR archived, 2026-11-30)
- [ ] ~~Decide on TPU Research Cloud~~ dropped (GTR archived, 2026-11-30)
- [x] HellaSwag benchmark (`neuralgtr bench`) next to perplexity
- [x] Frequent checkpoints, snapshots and off-machine sync (`keep_ckpts`, `sync_cmd`)
- [x] Train the 32k tokenizer and tokenize 2B tokens + 294K chat conversations locally (4.5 GB)
- [x] Bias and refusal evals: measure, don't hand-edit (`eval-chat`; extend the prompt sets)
- [x] Tool calling in the API (`tools`, `tool_calls`); synthetic tool-use and search-grounded SFT data
- [x] Tool-use and citation evals (`eval-chat --suite tools|citations`)
- [x] Memory evals: the helpers suite scores the memory add / update / delete call, and the app-context suite
      checks that replies use stored memories (`neuralgtr/evals/skill_evals.py`)
- [ ] ~~Memory-quality eval for recall: which memories are ranked in, and the add / update guards~~ dropped (GTR archived, 2026-11-30)
- [x] Speculative decoding for GGUF serving (MTP head, ~1.6x); API versioning policy
- [x] Fine-tunes that call tools and cite [n] (v4 superseded by v5; v6 served; v8 trained 2026-11-27, [model-versions.md](../models/model-versions.md))
- [ ] ~~Serve GTR v8~~ dropped: GTR is archived (2026-11-30). Done before that:
  - [x] v8 trained: `neuralgtr-finetune` Kaggle Versions 8 + 9, all 1,163 steps ([fine-tune-log.md](../models/fine-tune-log.md#v8-session-2-2026-11-27))
  - [x] GGUF downloaded to `exports/gtr-1-9b-ft-chat-v8-gguf/` (`gtr-1-9b-ft-chat-Q4_K_M.gguf`, 5.83 GB, checked to differ from v6; `mmproj-F16.gguf`)
  - [x] On the `neuralgtr-models` volume: `gtr-1-9b-ft-chat-v8-Q4_K_M.gguf`, `gtr-1-9b-ft-chat-v8-mmproj-F16.gguf` and the untouched base
    `qwen3.5-9b-hauhau-Q4_K_M.gguf`. v6's `gtr-1-9b-ft-chat-Q4_K_M.gguf` is untouched and still served by the `neuralgtr` app
  - [x] Base deployed as its own scale-to-zero app `neuralgtr-base` (`https://<workspace>--neuralgtr-gpu-base.us-east.modal.run`,
    model id `qwen3.5-9b-hauhau`): `APP=neuralgtr-base LABEL=neuralgtr-gpu-base MODEL_ID=qwen3.5-9b-hauhau MODEL_FILE=qwen3.5-9b-hauhau-Q4_K_M.gguf uvx modal deploy deploy/modal/gtr_gpu.py`
  - [x] v8 deployed as a candidate app `neuralgtr-v8` beside the live v6 (`https://<workspace>--neuralgtr-gpu-v8.us-east.modal.run`, model id
    `gtr-1-9b-ft-chat`): `APP=neuralgtr-v8 LABEL=neuralgtr-gpu-v8 MODEL_FILE=gtr-1-9b-ft-chat-v8-Q4_K_M.gguf MMPROJ_FILE=gtr-1-9b-ft-chat-v8-mmproj-F16.gguf uvx modal deploy deploy/modal/gtr_gpu.py`
  - [x] Evals fixed: a model cut off by max tokens inside a tool call (v6 looped in `run_python`) left arguments that aren't JSON, and
    llama-server answered 500 to the next request, which ended the whole run. `history_call` (`neuralgtr/evals/suites.py`, used by
    `agent_evals.py` too) re-encodes them as the app's `toolArguments` does; test in `tests/evals/test_evals.py`. Not committed yet
- [ ] ~~What's left for v8, in order~~ dropped (GTR archived, 2026-11-30); the plan as it stood:
  1. **Finish eval set v2 on all three models** (started 2026-11-28 on the fixed code, all three in parallel; our own suites first, then
     `general`). A run is done when both of its reports exist; if a run dies, rerun only that model. Each model, from the repo root:

     ```bash
     export NEURALGTR_API_KEY=...   # the NEURALGTR_API_KEY line in web/.env.local (same key as the Modal secret neuralgtr-api-key)
     curl -H "Authorization: Bearer $NEURALGTR_API_KEY" URL/v1/models   # wake the GPU; repeat until 200 (it answers 503 while loading, ~1 min)
     uv run neuralgtr eval-chat --url URL --model ID --suite all --concurrency 8 --out reports/NAME.json
     uv run neuralgtr eval-chat --url URL --model ID --suite general --concurrency 8 --out reports/NAME-general.json
     ```

     | NAME | URL | ID |
     | --- | --- | --- |
     | `qwen3.5-9b-hauhau-v2` | `https://<workspace>--neuralgtr-gpu-base.us-east.modal.run` | `qwen3.5-9b-hauhau` |
     | `gtr-1-9b-ft-chat-v6-v2` | `https://<workspace>--neuralgtr-gpu.us-east.modal.run` (the live app) | `gtr-1-9b-ft-chat` |
     | `gtr-1-9b-ft-chat-v8` | `https://<workspace>--neuralgtr-gpu-v8.us-east.modal.run` | `gtr-1-9b-ft-chat` |

     Same flags for all three (1 sample, temperature 0, default seed). The `judge` suite is skipped (it needs `--judge-url` to a
     stronger model); the official Qwen3.5-9B general baseline and labeling the frozen real-search set are still open
     ([model-versions.md](../models/model-versions.md)) and not needed for this gate. The `agent` suite has no baseline yet, so the gate
     only checks its own limits.
  2. **Run the gate:** `uv run neuralgtr gate --report reports/gtr-1-9b-ft-chat-v8.json reports/gtr-1-9b-ft-chat-v8-general.json --baseline reports/gtr-1-9b-ft-chat-v6-v2.json reports/gtr-1-9b-ft-chat-v6-v2-general.json reports/qwen3.5-9b-hauhau-v2.json reports/qwen3.5-9b-hauhau-v2-general.json`.
     Record the result (every principle limit and every significant drop) in [model-versions.md](../models/model-versions.md)'s v8 row
     and section and in [fine-tune-log.md](../models/fine-tune-log.md).
  3. **If it fails:** keep v6 and `GTR_HIDDEN`; write each failing metric into model-versions.md "Needed changes" with the fix in the data
     for v9. Never loosen a limit in `neuralgtr/evals/gate.py`. Stop the two candidate apps (step 5).
  4. **If it passes, switch GTR to v8:**
     - Serve it: `MODEL_FILE=gtr-1-9b-ft-chat-v8-Q4_K_M.gguf MMPROJ_FILE=gtr-1-9b-ft-chat-v8-mmproj-F16.gguf uvx modal deploy deploy/modal/gtr_gpu.py`
       (the `neuralgtr` app, same URL, so `NEURALGTR_API_URLS` doesn't change), then check one chat through the web app on :3000.
       Rollback: the same command with `MODEL_FILE=gtr-1-9b-ft-chat-Q4_K_M.gguf` and no `MMPROJ_FILE`.
     - Make v8 the default: `SETTINGS["MODEL_FILE"]` in `deploy/modal/gtr_gpu.py` and the setup commands in its docstring and in
       docs/operations/hosting.md (they still name the v6 file).
     - Unhide GTR: `GTR_HIDDEN = false` in `web/src/lib/models/model-choice.ts` (the test in `model-choice.test.ts` covers both values);
       update the comment in `web/src/lib/chat/api-client.ts`, the `GTR_HIDDEN` notes in AGENTS.md, model-versions.md (line "GTR is hidden
       in the app until v8 is ready"), docs/product/web.md (the `GTR_HIDDEN` note in the model picker section) and README.md
       ("GTR Family (hidden until v8)"). Decide with the owner whether GTR becomes the
       default chat model again (now Qwen4 35B for chats and Code).
     - Docs: model-versions.md v8 row → **served**, v6 → previous; README models section if it names v6.
     - Checks: `cd web && npm run lint && npm test && npm run build`, `uv run pytest -q`, `uv run ruff check .`, then commit.
  5. **Clean up:** `uvx modal app stop neuralgtr-v8` and `uvx modal app stop neuralgtr-base` (both scale to zero, so they cost nothing while
     idle, but they shouldn't linger). Keep the base GGUF on the volume for the next gate. `~/Downloads` is already empty; the v8 files
     stay in `exports/gtr-1-9b-ft-chat-v8-gguf/` (gitignored)

### open-weight fine-tune (see plan-2026-q4.md)
- [x] Owner: pick an Apache-2.0 base model and the fine-tune model id (Qwen3.5-9B → `gtr-1-9b-ft-chat`)
- [x] `neuralgtr export-sft` (filtered chat data as JSONL) and `neuralgtr eval-chat`
- [x] Export the chat data for it (`export-sft --model-id`, 295K conversations)
- [x] LoRA fine-tune (QLoRA on Kaggle), refusal/bias/identity evals, GGUF, local serving (v3-v6)
- [x] Base-agnostic recipe (settings only, loss mask from the chat template) and a release gate ([model-spec.md](../models/model-spec.md))
- [ ] ~~A bigger base (27B-70B) on a rented 80 GB GPU; multi-GPU (FSDP) fine-tuning for bigger ones~~ dropped (GTR archived, 2026-11-30)

### gtr-1-lite and beyond
- [ ] ~~Multi-GPU DDP run; FSDP if memory requires it~~ dropped (GTR archived, 2026-11-30)
- [x] RoPE scaling (YaRN / linear) and a long-context stage config (`gtr-1-mini-long`, 1K → 4K)
- [ ] ~~Long-document data source for the long-context stage; larger data mix (code, math, multilingual)~~ dropped (GTR archived, 2026-11-30)
- [x] Safetensors export (`neuralgtr export`) and safe checkpoint loading
- [ ] ~~Quantized inference (int8/int4) for local use~~ dropped (GTR archived, 2026-11-30)
- [x] Hosted serving: unified KV cache (full context per chat), 8 batched replies on Modal, load test
- [ ] ~~Concurrent users: export to the Hugging Face Llama format and serve with a
      standard inference engine (vLLM, llama.cpp) instead of hand-writing batching~~ dropped (GTR archived, 2026-11-30)
