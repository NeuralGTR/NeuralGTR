# Product direction

Decided by the owner on 2026-11-24 and updated on 2026-11-29 and 2026-11-30. This replaces "the AI app without limits" as
what NeuralGTR is.

## In one line

**NeuralGTR is a free, open-source AI workspace for every model: run one on your own computer, bring any
provider, or use a hosted one. Private by default, no account needed.**

## What changed on 2026-11-30

- **Our own models are archived.** NeuralGTR no longer builds models of its own: the GTR family, both the
  from-scratch models and the fine-tunes, is archived ([decisions.md](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)).
  NeuralGTR is the workspace for models made by others: local models, the user's own providers and the open
  models we host. The GTR code, data tools and docs stay in the repository, marked archived, but the README,
  the website, the app and the docs no longer present GTR.

## What changed on 2026-11-29

- **Every model, local first.** A model running on the user's own computer is the main way to use NeuralGTR,
  next to the user's own provider keys and our hosted models. The desktop app is the main product: on first
  run it should leave the user chatting with a local model in minutes, without an account.
- **GTR is one of the models, not the reason for the app.** (Superseded on 2026-11-30: GTR is archived.)
- **Free.** There is no paid plan. The hosted models have a daily limit so the hosting budget covers them; local
  models and the user's own keys have none.
- **Open source** under AGPL-3.0 ([decisions.md](../project/decisions.md#2026-11-29-the-code-is-agpl-30)).

## Why we changed on 2026-11-24

The goal is consumer users. "No limits" as the headline works against that:

- App Store and Google Play review an app by how it is pitched as well as by what it does, and
  both expect AI apps to prevent objectionable output.
- Payment processors restrict adult-content businesses, and "AI without limits" reads as one.
- The audience that word draws is small and leans toward explicit content.

What made the project worth doing still holds: a model that answers straight and treats adults
like adults, and owning the whole stack. Neither needs "no limits" as the headline. The new
headline rests on what a big lab can't easily copy: privacy, freedom to pick any model, and an app
that runs on your own computer.

## The parts

### 1. Private by default

Privacy is the main promise, so every claim we make must be true today. Status as of 2026-11-29:

| Promise | Status |
| --- | --- |
| Guests chat without an account; their chats stay in their browser | true ([web.md](web.md)) |
| Synced data is encrypted at rest with a key per user | true ([sync.md](sync.md)) |
| Private chats never leave the device for sync | true ([sync.md](sync.md)) |
| We don't train on users' chats | true today (no pipeline uses them); must stay opt-in only if ever added |
| No ads, no selling data | policy, written into the privacy policy (`/privacy-policy`, 2026-12-01) |
| The models we host run on servers we control, not a third-party AI API | true for the hosted open models ([hosting.md](../operations/hosting.md)) |
| The whole app can be self-hosted, including the model | true ([hosting.md](../operations/hosting.md)) |
| With a local model in the desktop app, chats never leave the computer | true ([desktop.md](desktop.md#local-models)); a web search sends its search words, not the chat, to the search engine, which is ours unless the user chose one, and the app says so ([search.md](search.md#in-the-desktop-app)) |
| The app works without an account | true: the desktop app runs with accounts off, and the web app lets guests chat |
| The code is open source | licensed AGPL-3.0 and the repository is public (`SOURCE_URL` in `web/src/lib/site.ts`, set 2026-11-29), so the website says it and links to the code |
| Usage statistics are first-party, never include what people type or who they are, and turn off with one switch that deletes what was counted for that browser; the desktop app's daily count of copies in use has no id and turns off with the same switch | true ([analytics.md](analytics.md)) |
| Message text is not written to server logs | true (checked 2026-11-24: the web app logs no message text; llama-server must run without verbose logging) |
| The phone relay can't read the Code sessions it passes between a paired phone or browser and the desktop app | true: end-to-end encrypted; it sees room ids, frame sizes and times, and IPs ([phone.md](phone.md#what-the-relay-sees)) |
| Local Anywhere's messages between a phone or browser and the computer are end-to-end encrypted, and the relay can't read them | true: the same channel ([local-anywhere.md](local-anywhere.md#what-is-private)); a chat that is then synced is stored as any other |
| "We can't read your chats" | **not true**: encryption is server-side, and the server sees each message when it forwards it to the model. Never claim this unless end-to-end encryption is built (owner's call; see [decisions.md](../project/decisions.md)) |

Marketing copy may only use promises marked true.

### 2. Bring your own model

Users can paste an API key for an external AI provider, or point the app at any
OpenAI-compatible endpoint (OpenRouter, a local Ollama or LM Studio), and use it with every app
feature: search, memory, documents, the side editor, visual answers, voice.

Rules:

- **Honest about where a chat goes.** Whenever a chat uses an external model, the app says which
  provider receives it and that the provider's own data policy applies. Our privacy promises above
  cover the app and the models we host, not what an external provider does.
- **Keys are secrets.** Encrypted per user (like sync), never logged, never sent back to the
  browser after saving, removable at any time. An option keeps a key on the device only.
- **User-chosen endpoints go through the SSRF guard** (`checkUrl` plus the resolved-address check).
  Private and local addresses stay blocked on the hosted app; local models are for self-hosted
  and desktop builds.
- **Each model keeps its own identity.** The app tells each model its own name and maker, never another one.
- **External models follow their provider's rules.** We
  don't add filters to external models, and we don't try to get around their providers' policies.

Status: built (2026-11-24). OpenAI, Anthropic (including tool calls), OpenRouter and custom
OpenAI-compatible servers, keys on the device or encrypted in the account, and the per-chat
provider notice. How it works: [providers.md](providers.md).

### 3. GTR: straight answers

**Archived (2026-11-30).** NeuralGTR no longer offers GTR; this section is kept as the record of how it was meant
to behave, should it ever come back.

GTR was one of the models NeuralGTR offered (hidden in the picker until v8). Its behavior doesn't change
([model-spec.md](../models/model-spec.md)): no refusal training, no moralizing, no bias, the one hard
block on CSAM, its own identity. What changes is how we describe it: "straight answers, no
lectures" in public, rather than "no limits".

**No biased answers is a core promise** (owner, 2026-11-25): GTR takes no side of its own on
contested questions, gives each main view fairly, and treats paired groups the same
([model-spec.md](../models/model-spec.md#no-biased-answers-core)). It belongs in how we describe GTR
alongside "straight answers": straight answers, no lectures, no slant.

## Channels

| | Web app | App Store / Google Play |
| --- | --- | --- |
| Pitch | private workspace, any model | the same |
| Hosted models' content setting | full; explicit content only behind real age checks, and only where the host's and payment processor's terms allow it | `NEURALGTR_CONTENT_POLICY=no-explicit` |
| Required extras | age checks where the law needs them | report button on replies, age rating, the stores' AI-content rules |
| Payment | none: the app is free | none: the app is free |

External models work the same on every channel. Users pay their providers directly; we sell nothing.
If a paid plan is ever added, it goes through a processor whose restricted-business rules were read first,
and through store billing for anything sold inside a store app.

## What this means for agents

- Describe NeuralGTR as above in the README, docs and app copy: every model, local first, private, free.
  Don't lead with having few limits or filters, and don't present GTR: it is archived (2026-11-30).
- Don't add a privacy claim to copy or docs without a "true" row in the table above.
- Provider integrations may name other AI companies: that's technically necessary (AGENTS.md).
