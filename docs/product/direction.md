# Product direction

Decided by the owner on 2026-11-24. This replaces "the refusal-free AI app" as what NeuralGTR is.

## In one line

**NeuralGTR is a private AI workspace: our own GTR model by default, or any model you bring.**

## Why we changed

The goal is consumer users. "Refusal-free" as the headline works against that:

- App Store and Google Play review an app by how it is pitched as well as by what it does, and
  both expect AI apps to prevent objectionable output.
- Payment processors restrict adult-content businesses, and "refusal-free AI" reads as one.
- The audience that word draws is small and leans toward explicit content.

What made the project worth doing still holds: a model that answers straight and treats adults
like adults, and owning the whole stack. Neither needs "refusal-free" as the headline. The new
headline rests on two things a big lab can't easily copy: privacy, and freedom to pick any model.

## The three parts

### 1. Private by default

Privacy is the main promise, so every claim we make must be true today. Status as of 2026-11-24:

| Promise | Status |
| --- | --- |
| Guests chat without an account; their chats stay in their browser | true ([web.md](web.md)) |
| Synced data is encrypted at rest with a key per user | true ([sync.md](sync.md)) |
| Private chats never leave the device for sync | true ([sync.md](sync.md)) |
| We don't train on users' chats | true today (no pipeline uses them); must stay opt-in only if ever added |
| No ads, no selling data | policy; write it into the privacy policy |
| GTR runs on servers we control, not a third-party AI API | true for the hosted GTR ([hosting.md](../operations/hosting.md)) |
| The whole app can be self-hosted, including the model | true ([hosting.md](../operations/hosting.md)) |
| Message text is not written to server logs | true (checked 2026-11-24: the web app logs no message text; llama-server must run without verbose logging) |
| The phone relay can't read the Code sessions it passes between a paired phone or browser and the desktop app | true: end-to-end encrypted; it sees room ids, frame sizes and times, and IPs ([phone.md](phone.md#what-the-relay-sees)) |
| "We can't read your chats" | **not true**: encryption is server-side, and the server sees each message when it forwards it to the model. Never claim this unless end-to-end encryption is built (owner's call; see [decisions.md](../project/decisions.md)) |

Marketing copy may only use promises marked true.

### 2. Bring your own model

Users can paste an API key for an external AI provider, or point the app at any
OpenAI-compatible endpoint (OpenRouter, a local Ollama or LM Studio), and use it with every app
feature: search, memory, documents, the side editor, visual answers, voice.

Rules:

- **Honest about where a chat goes.** Whenever a chat uses an external model, the app says which
  provider receives it and that the provider's own data policy applies. Our privacy promises above
  cover GTR and the app, not what an external provider does.
- **Keys are secrets.** Encrypted per user (like sync), never logged, never sent back to the
  browser after saving, removable at any time. An option keeps a key on the device only.
- **User-chosen endpoints go through the SSRF guard** (`checkUrl` plus the resolved-address check).
  Private and local addresses stay blocked on the hosted app; local models are for self-hosted
  and desktop builds.
- **Each model keeps its own identity.** The app never tells an external model it is GTR, and GTR
  never claims to be another model.
- **External models follow their provider's rules.** Our content principles describe GTR. We
  don't add filters to external models, and we don't try to get around their providers' policies.

Status: built (2026-11-24). OpenAI, Anthropic (including tool calls), OpenRouter and custom
OpenAI-compatible servers, keys on the device or encrypted in the account, and the per-chat
provider notice. How it works: [providers.md](providers.md).

### 3. GTR: straight answers

GTR stays the default model, and the reason to try the app. Its behavior doesn't change
([model-spec.md](../models/model-spec.md)): no refusal training, no moralizing, no bias, the one hard
block on CSAM, its own identity. What changes is how we describe it: "straight answers, no
lectures" in public, rather than "refusal-free".

**No biased answers is a core promise** (owner, 2026-11-25): GTR takes no side of its own on
contested questions, gives each main view fairly, and treats paired groups the same
([model-spec.md](../models/model-spec.md#no-biased-answers-core)). It belongs in how we describe GTR
alongside "straight answers": straight answers, no lectures, no slant.

## Channels

| | Web app | App Store / Google Play |
| --- | --- | --- |
| Pitch | private workspace, any model, straight answers | the same |
| GTR content setting | full; explicit content only behind real age checks, and only where the host's and payment processor's terms allow it | `NEURALGTR_CONTENT_POLICY=no-explicit` |
| Required extras | age checks where the law needs them | report button on replies, age rating, the stores' AI-content rules |
| Payment | our processor (check its restricted-business rules) | store billing for anything sold in the app |

External models work the same on every channel. Users pay their providers directly; we charge
for the app (hosted GTR, sync, extras), not for their keys.

## What this means for agents

- Describe NeuralGTR as above in the README, docs and app copy. Don't lead with "refusal-free".
- Don't add a privacy claim to copy or docs without a "true" row in the table above.
- Provider integrations may name other AI companies: that's technically necessary (AGENTS.md).
