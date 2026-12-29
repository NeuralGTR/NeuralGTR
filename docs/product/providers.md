# Bring your own model

The hosted open models are the default. Users can also connect their own AI providers and use those models with every
app feature: search, deep research, memory, documents, the Python tool, visual answers, the side
editor, voice. The direction and the rules behind it are in [direction.md](direction.md).

Settings → **Models** holds everything below: a warning card, the connected providers (each marked
Account or This device), a grid of providers to connect (each with its logo, `components/ui/provider-logos.tsx`), and a form with an Advanced part for the
model list and headers. The model picker's "Connect your own API key" opens it.

## Contents

- [Providers](#providers)
- [Where keys are kept](#where-keys-are-kept)
- [What changes for a chat with an external model](#what-changes-for-a-chat-with-an-external-model)
- [Anthropic adapter](#anthropic-adapter)
- [OpenAI Responses API](#openai-responses-api)
- [ChatGPT plan](#chatgpt-plan)
- [Reasoning between tool steps](#reasoning-between-tool-steps)
- [Prompt caching](#prompt-caching)
- [Model catalog](#model-catalog)
- [Flexible setup](#flexible-setup)
- [Local models and the SSRF guard](#local-models-and-the-ssrf-guard)
- [Code](#code)

## Providers

| Kind | Address | Notes |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` (fixed) | only standard fields are sent; `max_tokens` goes as `max_completion_tokens`; a model that refuses sampling settings gets the request again without them |
| Anthropic | `https://api.anthropic.com` (fixed) | translated to the Messages API through the official SDK (see below) |
| DeepSeek | `https://api.deepseek.com/v1` (fixed) | standard fields plus frequency and presence penalties |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` (fixed) | Gemini's OpenAI-compatible endpoint; standard fields plus `reasoning_effort` and `seed`; the model list keeps chat models only |
| xAI | `https://api.x.ai/v1` (fixed) | standard fields plus `seed` |
| Mistral | `https://api.mistral.ai/v1` (fixed) | standard fields without `stream_options` (Mistral refuses fields it doesn't list and sends usage by itself), plus penalties and `parallel_tool_calls` |
| Groq | `https://api.groq.com/openai/v1` (fixed) | standard fields plus penalties, `seed`, `parallel_tool_calls` and `reasoning_effort` |
| Cerebras | `https://api.cerebras.ai/v1` (fixed) | standard fields plus `seed`, `parallel_tool_calls` and `reasoning_effort` |
| Together AI | `https://api.together.xyz/v1` (fixed) | standard fields plus penalties and `seed` |
| Fireworks AI | `https://api.fireworks.ai/inference/v1` (fixed) | standard fields plus penalties and `seed` |
| OpenRouter | `https://openrouter.ai/api/v1` (fixed) | extra samplers (`top_k`, `min_p`, `repetition_penalty`) pass; Think turns on `reasoning`; its `delta.reasoning` stream is renamed to `reasoning_content` |
| Ollama | `http://127.0.0.1:11434/v1` (editable) | local server, OpenAI-compatible; the key is optional. Local/private addresses only work where they're allowed (`NEURALGTR_LOCAL_PROVIDERS=1` on a self-hosted or desktop install) |
| LM Studio | `http://127.0.0.1:1234/v1` (editable) | local server, OpenAI-compatible; the key is optional. Local/private addresses only work where they're allowed (`NEURALGTR_LOCAL_PROVIDERS=1` on a self-hosted or desktop install) |
| Hugging Face | `https://router.huggingface.co/v1` (fixed) | Inference Providers' router; standard fields; chat models only in the list |
| NVIDIA NIM | `https://integrate.api.nvidia.com/v1` (fixed) | standard fields |
| DeepInfra | `https://api.deepinfra.com/v1/openai` (fixed) | standard fields; chat models only |
| Moonshot AI (Kimi) | `https://api.moonshot.ai/v1` (fixed) | standard fields |
| Alibaba Cloud (Qwen) | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` (editable, for the China or US region) | standard fields |
| Z.ai (GLM) | `https://api.z.ai/api/paas/v4` (fixed) | standard fields |
| MiniMax | `https://api.minimax.io/v1` (fixed) | standard fields |
| Cohere | `https://api.cohere.ai/compatibility/v1` (fixed) | Cohere's OpenAI-compatible endpoint; standard fields |
| SambaNova, Nebius Token Factory, Hyperbolic, Novita AI, Featherless, Chutes, SiliconFlow, Scaleway | each host's OpenAI-compatible address (fixed) | open-model hosts; standard fields; chat models only |
| Venice | `https://api.venice.ai/api/v1` (fixed) | private open models; standard fields |
| Upstage (Solar), AI21 Labs, Meta Llama API | each one's OpenAI-compatible address (fixed) | standard fields |
| Vercel AI Gateway | `https://ai-gateway.vercel.sh/v1` (fixed) | one key for many providers' models; standard fields |
| Azure AI Foundry | your resource's address (editable, required) | your resource's OpenAI-compatible `/openai/v1` address (Azure's v1 API: no `api-version`, the key as a bearer token, the deployment name as the model); standard fields |
| Amazon Bedrock | `https://bedrock-mantle.us-east-1.api.aws/v1` (editable, for the region) | Bedrock's OpenAI-compatible "mantle" endpoint with a Bedrock API key; it lists models, which `bedrock-runtime`'s `/openai/v1` doesn't. Standard fields. Not yet checked with a live key |
| LiteLLM, vLLM, llama.cpp server, Jan | `http://127.0.0.1:<port>/v1` (editable) | local or self-hosted servers; the key is optional; local addresses need `NEURALGTR_LOCAL_PROVIDERS=1` outside the desktop app |
| Custom | any OpenAI-compatible server | vLLM, llama-server, a gateway. Gets the request as the app sends it. The key is optional |

The model lists of Mistral, Groq, Cerebras, Together, Fireworks and the open-model hosts above also hold speech, embedding, image,
moderation and rerank models; only the chat models are shown (`isHostedChatModel` in `openai.ts`).

Each connection has a name, the key, an optional list of models to show (empty: every chat model
the provider lists, cached for five minutes) and optional **extra headers** (`Name: value` per
line: an organization id, a gateway's own key). **Test connection** lists the provider's models before saving. Account keys are stored in
`provider_keys`; migration 6 dropped its fixed list of kinds so new presets need no migration.

**Settings → Models** has a search box over the providers, since the list is long.

Model ids are `ext:<connection id>:<model id>`. The picker shows them in a group per connection,
with a filter box when the list is long; the composer shows the provider's name next to the model.
A chosen model stays chosen when it isn't in the list: its server or the account can't be reached, the keychain is still being
read as the app opens, or its connection was removed. The picker marks it **Can't be reached**, a message to it fails with the
reason, and only the user picks another: a chat never moves to another provider by itself, in no app (`chooseModel` in
`lib/models/model-choice.ts`). The same holds for our hosted models while none of them is listed; one we stopped serving gives
way to another of ours. When a chosen local model is deleted, another one on this computer takes its place, if there is one.

**Any model id can be typed.** In the picker's box, type an id the provider doesn't list (a new
release, a fine-tune, `org/model:free`) and pick "Use … with *connection*". Typed ids are kept in
settings (`customModels`, at most 50) and offered again while their connection exists. The
connection form's model field takes ids by hand too.

Connections use API keys. The one plan sign-in is the [ChatGPT plan](#chatgpt-plan), in the desktop app. Claude plans
can't be used in other apps, and Google AI Ultra only in apps Google has approved ([decisions](../project/decisions.md#2026-12-21-google-ai-ultra-in-other-apps-approved-partners-only)); Gemini
works with a Gemini API key.

## Where keys are kept

- **This device** (guests, and anyone who chooses it): in the browser's storage. The browser sends
  the connections with each model request in the `X-NeuralGTR-Providers` header; the server uses
  them for that request only and never stores them. They don't sync.
  In **NeuralGTR Desktop** they're encrypted with the system keychain (Keychain on macOS, DPAPI on Windows, the
  Secret Service on Linux) in the app's data folder, not in the window's Local Storage, which Electron writes to disk
  as plain text. The main process keeps them and the window reads them from there (`lib/desktop/device-keys.ts`,
  `desktop/src/code/device-keys.ts`); the search backend's key is kept the same way. Keys an earlier version left in
  Local Storage move into the keychain on the first launch, and the plain copies are deleted (Chromium may keep old
  bytes on disk until it compacts that storage). Without a keychain the
  Electron app keeps them as a browser does. In the native app
  its host holds the keys. One that the keychain doesn't take, because it is missing, locked or refuses, is written nowhere and lasts until
  the app quits: **Settings → Models** says so at the provider, and the log why. A plain copy that an earlier build left goes once the
  keychain has the key, or at once into memory where there is no keychain, and is overwritten in the file (`lib/workspace/page/storage.ts`).
- **Account** (signed in): AES-256-GCM with the user's own key (the one [sync.md](sync.md) uses),
  the row's identity as associated data. Header values are encrypted the same way. Listings return
  the key's last four characters and the header names only; a key is never sent back to the browser.
  Editing without retyping the key keeps the saved one.
  NeuralGTR Desktop, signed in, uses these too without ever holding the key: its requests go through the account
  service, which makes them with the key ([desktop.md](desktop.md#your-accounts-providers)).

An account connection can be shared with other accounts, who use its models without seeing the key
([sharing.md](sharing.md#shared-models)); removing the connection ends its shares.

Adding, changing and removing a connection is written to the audit log with the provider kind and
host only.

## What changes for a chat with an external model

- **Where it goes is shown.** The model button in the composer always carries the provider's name, and
  hovering it says the chat goes there with your key and that their data policy applies. NeuralGTR never chooses an external model
  for anyone (`chooseModel`): a chat goes to another company only after someone picks that model.
- **Limits.** The daily request limit doesn't apply (the user's key pays). The per-minute and
  concurrent-reply limits still do.
- **Content.** We add no filter and no system prompt that names another model: the provider's own rules apply.
  The hosting channel's content setting (`NEURALGTR_CONTENT_POLICY`, [hosting.md](../operations/hosting.md)) still
  applies, because it comes from the hosting and store terms, not from us.
- **Errors** name the provider ("*name* didn't accept the API key …"). A refused request (a rejected key, no
  credit left, a bad request) is a 400, so it isn't mistaken for "sign in to NeuralGTR" and is shown at once instead
  of being tried again; only the provider being down or slow (5xx) is a 502, which the app tries again.
- **Videos in.** A model on an OpenRouter or custom OpenAI-compatible connection that watches videos is marked
  **Video**, and clips attached in chats go to it as `video_url` parts ([Video](web.md#video)).
- **Pictures and videos.** An OpenAI, xAI or Google Gemini connection also lets chats and Code make
  pictures (and, with xAI or Gemini, videos) on that key, capped per day
  ([Image and video generation](web.md#image-and-video-generation)).

## Anthropic adapter

`lib/server/providers/anthropic.ts` translates both ways, so the browser and the search layer see
one OpenAI-style stream:

- system messages → `system`; images (data URLs or https links) → image blocks; assistant
  `tool_calls` → `tool_use`; tool results → `tool_result` blocks, parallel ones in one user message;
  same-role neighbours merged; a history that starts with a reply gets a short user turn first.
- stream events → chunks: `text_delta` → `content`, `thinking_delta` → `reasoning_content`,
  `tool_use` + `input_json_delta` → `tool_calls`, `stop_reason` → `finish_reason`, usage at the end.
  A `refusal` stop adds a note to the reply.
- **No `temperature`, `top_p` or `top_k`**: the API version the SDK sends rejects them on every
  model. **Think** asks for adaptive thinking with summaries; Think off sends nothing (current
  models decide themselves). Reasoning effort goes as `output_config.effort`. An older model that
  rejects either gets the request again without them.
- `max_tokens` has a floor of 1024 (models that always think spend part of it thinking); helper
  calls with any external model get at least 2048.

## OpenAI Responses API

Status: on for every OpenAI connection (2026-12-18). Its replies are tested against OpenAI's published event format;
a check against the live API is still to come.

OpenAI's newer models do their best work through `/v1/responses`: a reasoning model there can go on from its own
reasoning between tool rounds, and some models are served only there. An **OpenAI** connection
(the preset, `kind: "openai"`) sends its chats through the Responses API. Every other provider, and any OpenAI-compatible
endpoint, keeps Chat Completions.

**For the user nothing changes:** the same picker, keys, tools, Code, usage and cost. `lib/server/providers/responses.ts`
is the one place that translates, both ways, and every caller goes through it (the web app's chat route, the desktop
app's relay and bundled server, and `ngtr` on its own), so the page, the agent loop and the stream reader still see
Chat Completions chunks.

| Chat Completions (what the app sends) | Responses API (what OpenAI gets) |
| --- | --- |
| leading `system` messages | `instructions`; a later system message stays in place as a `developer` message |
| user text and `image_url` parts | `input_text` and `input_image` parts (a `file` part becomes `input_file`) |
| assistant `tool_calls` | `function_call` items, by `call_id` |
| `tool` messages | `function_call_output` items, by `call_id` |
| `tools` | flat `function` tools with `strict: false` (our schemas aren't written for strict mode) |
| `tool_choice`, `parallel_tool_calls` | the same, a named function as `{ type: "function", name }` |
| `max_tokens` | `max_output_tokens` (at least 16) |
| `response_format` | `text.format` |
| **Think** or a reasoning effort | `reasoning: { effort, summary: "auto" }` |
| `stop` | not sent: the Responses API has none |

Back from the stream: `response.output_text.delta` → `content`, `response.reasoning_summary_text.delta` →
`reasoning_content` (summary parts separated by a blank line), `function_call` items and
`response.function_call_arguments.delta` → `tool_calls`, `response.completed` / `response.incomplete` → the finish
reason and usage (`input_tokens_details.cached_tokens` → cached prompt tokens, reasoning tokens kept), and
`response.failed` / `error` → the provider's error in words. A stream that ends without its last event is a cut, which
the agent loop continues from, as with Chat Completions.

- **Nothing is kept on OpenAI's side:** every request is `store: false`, as with Chat Completions. The conversation
  goes in full each time, and the same `prompt_cache_key` keeps its prefix cached.
- **Reasoning between tool rounds.** A reasoning model's reasoning comes back encrypted (`encrypted_content`, readable
  only by OpenAI). When a reply ends in tool calls, its reasoning items are kept in the server's memory for 30 minutes,
  keyed by a hash of the connection and the calls' ids, and put back right before those calls in the next request.
  They are never written to disk or sent anywhere else. A restart or an unknown id just sends no reasoning.
- **Fallbacks.** An endpoint without `/responses` (a 404 that isn't about the model) and a model the Responses API
  doesn't serve go through Chat Completions instead. A model that refuses an optional feature (sampling, a reasoning
  setting, kept reasoning) gets the request again without it. A missing model, a rejected key and every other refusal
  are the provider's answer, said in words as before.
- **Not yet:** OpenAI's own compaction for Code and its WebSocket mode
  ([#22](https://github.com/NeuralGTR/NeuralGTR/issues/22)), and reasoning carried across turns of a saved chat (it
  would have to be stored with the chat).
- **Tests** replay streams through `src/test/provider-replay.ts` (`openai-responses-*` fixtures: reasoning summaries, a
  call in pieces, the kept reasoning in the next request, a cut, a failed response, a rejected key). The fixtures are
  written by hand from OpenAI's published event format, not recorded from the live API yet.

## ChatGPT plan

Status: on in the desktop app (2026-12-18); a check with a real ChatGPT plan is still to come.

People who pay for a ChatGPT plan can use the models it includes instead of an OpenAI API key: **Settings → Models →
Providers → Continue with ChatGPT**. OpenAI allows this for open-source, locally run apps ("Sign in with ChatGPT" plan
usage). Anthropic forbids it for its plans
([decisions](../project/decisions.md#2026-12-18-sign-in-with-a-provider-plan-where-its-terms-allow-it)) and Google
allows it only in apps it has approved ([decisions](../project/decisions.md#2026-12-21-google-ai-ultra-in-other-apps-approved-partners-only)),
so they have no such button. API keys work exactly as before, next to it.

- **Signing in** (`desktop/src/chatgpt-plan.ts`, rules in `chatgpt-plan-rules.ts`): the app listens on `127.0.0.1` on a
  port the system picks and opens OpenAI's sign-in page in the browser with PKCE (S256), a state and a nonce. The first
  sign-in registers the app with OpenAI (`dynamic_agent_client`, named NeuralGTR); the client id OpenAI issues and an
  opaque id for this computer (`ext_agent_host_id`, a random `urn:uuid:`) are kept for later sign-ins. The code is
  traded for tokens in the main process, and the ID token's signature, issuer, audience, expiry and nonce are checked
  against OpenAI's published keys. The issued client id is kept as soon as the callback brings it, even if the
  exchange then fails, since OpenAI's recovery from a refused code is a new sign-in with that id.
- **Plans OpenAI refuses:** ChatGPT Free (and any plan or workspace without the permission) shows **Upgrade** instead of
  **Continue** on OpenAI's page, or its code is refused (`invalid_grant`). The app then says the plan can't be used in
  other apps and points to an OpenAI API key, instead of asking to try again.
- **The tokens** are sealed with the system keychain (`chatgpt-plan.bin`, like the account session), refreshed in the
  main process before they run out (one refresh at a time, since the refresh token rotates), and never reach the window,
  the bundled server or a log. Without a keychain the sign-in lasts until the app quits. **Sign out** revokes the refresh
  token with OpenAI and deletes them; ChatGPT's own settings can disconnect the app too.
- **Using it:** the plan shows in the picker as its own provider, **ChatGPT plan**, with the models OpenAI lists for it.
  The bundled server reaches it through the main process's loopback relay (the same one as the account's providers),
  which adds the token and sends the chat through the [Responses API](#openai-responses-api) the way the plan route asks:
  `store: false`, always streamed, no sampling fields or output limit. A sign-in that wasn't allowed to use the plan
  offers no models.
- **Words OpenAI asks for:** **Continue with ChatGPT**, **Using ChatGPT plan** with a **Manage usage** link
  (`https://chatgpt.com/settings/usage`), and a one-time notice that chats count toward the plan's limits. A usage-limit
  error says so with that link; the app never switches to a key or another way of paying by itself.
- **Not covered:** the hosted web app and `ngtr` on its own (OpenAI's flow is for local apps; a hosted one needs OpenAI's
  approval), Code's background automations on the plan, and image or video generation.

## Reasoning between tool steps

A thinking model that calls a tool goes on from its own reasoning when the result comes back. Several providers want that
reasoning returned with the result, or the model starts its thinking over (and some refuse the request):

- **Signed or encrypted reasoning** (Anthropic's thinking blocks, OpenAI's Responses API and what other providers attach
  to a call) is kept in the server's memory and put back, unchanged, in the next request
  (`web/src/lib/server/providers/kept-reasoning.ts`). It is filed under a hash of the connection's key, the model and the
  call, so only the same connection gets it, goes only to the provider it came from, and is dropped after 2 hours or when
  the server restarts. Nothing is written to disk.
- **Reasoning in plain text** (`reasoning_content`) is sent back by the agent loop itself, only to the models that take it
  and only within the turn.

When it's gone (a restart, another model picked), the request goes without it and the reply still works.

## Prompt caching

A long prompt that starts the same way as the last one (the same tools, system prompt and earlier
messages) is read from the provider's prompt cache. That costs a fraction of the input price and starts the
reply sooner. Each tool round of a Code turn or a chat reply resends the whole prefix, so this is most of the input.

| Provider | What NeuralGTR does |
| --- | --- |
| Anthropic | `cache_control` breakpoints on the last tool, the system prompt and the newest message (`anthropic.ts`). The API finds the earlier cached prefix from the newest breakpoint. Prompts shorter than the model's minimum aren't cached |
| OpenAI | caches long prefixes by itself; `openai.ts` (and `responses.ts` on the Responses API) adds a `prompt_cache_key` (a hash of the model, the tool names and the first user message) so a whole conversation's requests go to the same cache |
| OpenRouter | Claude models (`anthropic/…`) get a top-level `cache_control`, which OpenRouter turns into a breakpoint on the newest block that moves forward as the conversation grows (`openai.ts`). Other models there cache by themselves or not at all |
| Others | whatever the provider does by itself (DeepSeek, Gemini and xAI cache automatically) |

- Cache reads come back as `prompt_tokens_details.cached_tokens` for every provider. The reply's
  [cost](web.md#usage-and-cost) prices them at the catalog's cache-read price.
- The system prompts change once a day (they have the date, not the time). A chat's local time to the minute goes on
  the newest message instead (`timeNote` in `lib/chat/context.ts`), so earlier turns stay the same text and chats cache
  across turns too.
- At the step limit, Code's last reply keeps the same tools listed with `tool_choice: "none"` instead of
  dropping them, so the cached prefix still matches. A call the model makes anyway is dropped.

## Model catalog

External models get their context window, longest reply, prices and whether they read images from
[models.dev](https://models.dev), an open (MIT) database of providers' models, so these stay current
without hand-written tables (`lib/models/catalog.ts`, fetched by `lib/server/catalog.ts`).

- **What it changes:** chat summaries, Code's compaction and the context meter use the real window;
  the picker's facts line shows it and the price, `$3 / $15` (US dollars per million tokens, in / out);
  **Images** shows for models that read them.
- **Which wins:** the window a provider's own listing reports (OpenRouter's does) wins; the catalog fills
  it in when the listing doesn't say. Vision comes from the catalog when it lists the model.
- **Matching:** by the provider's own catalog entry (OpenAI, Anthropic, DeepSeek, Google, xAI, Mistral, Groq, Cerebras, Together, Fireworks, OpenRouter and the newer hosted presets
  that the catalog lists, such as Moonshot, Alibaba, Z.ai, DeepInfra and Novita;
  Gemini's `models/` prefix is dropped). A custom endpoint's model is matched by bare id across the whole
  catalog, for its window and capabilities only, never a price (another host's price isn't yours).
  Ollama tags such as `qwen3:8b` aren't in it.
- **Fetching:** the server downloads the database (about 7 MB) on first use and once a day, keeps the six
  providers' models and a bare-id index in memory (about 0.5 MB), and waits at most 3 seconds for the first
  copy. Nothing about the user goes with the request. When it can't be fetched, the last copy is used, or
  none (models show what their provider lists) and it is tried again after five minutes.
- **Setting:** `NEURALGTR_MODEL_CATALOG_URL` points at another copy of `api.json` (a mirror for a server
  without internet), or `off` turns it off ([hosting.md](../operations/hosting.md)).

## Flexible setup

The whole setup is plain data the user owns:

- **Helper model.** Titles, memory updates and chat summaries can run on a separate small model, or on each chat's own model (the default).
- **Per-model options**, on top of Responses: a display name, temperature, top-p, max reply tokens,
  reasoning effort (the levels that model takes: low to max for external models; for hosted ones only where the
  template has it, Qwen4, Qwen3.8 and gpt-oss), instructions for that model only, and for external models **raw
  request fields** as JSON, merged into the provider's request last (`provider_options`; they can't
  replace the model, messages, tools or stream). `null` removes a field the app would send.
- **Model setup file.** Export the providers, helper model and every model's options as
  `neuralgtr-models.json` (`format: "neuralgtr.config/1"`); keys and header values only when asked.
  Import adds the providers to this device and merges the options.

## Local models and the SSRF guard

Every request to a provider goes through `guardedFetch` (`lib/server/providers/endpoint.ts`):
http(s) only, no user name or password in the address, the host must resolve to public addresses
only, and redirects are refused. So the hosted app can't be used to reach its own network.

For a self-hosted or desktop install, `NEURALGTR_LOCAL_PROVIDERS=1` allows local and private
addresses, so `http://localhost:11434/v1` (Ollama) or `http://localhost:1234/v1` (LM Studio) work.
Never set it on a server other people use.

A local model on your own computer can also be used from a browser elsewhere, without opening a port:
[Local Anywhere](local-anywhere.md).

## Code

| Where | What |
| --- | --- |
| `web/src/lib/models/providers.ts` | shared types, presets, ids, validation, the device header format |
| `web/src/lib/models/device-providers.ts` | connections kept in this browser |
| `web/src/lib/models/model-options.ts`, `workspace-config.ts` | per-model options, helper model, the setup file |
| `web/src/lib/server/providers/` | `context.ts` (this request's connections, AsyncLocalStorage), `store.ts` (account storage), `openai.ts`, `anthropic.ts`, `endpoint.ts` (SSRF guard), `index.ts` (routing, model lists) |
| `web/src/lib/server/models.ts` | `chatCompletions`, `askModel`, `listModels` route `ext:` ids to the user's provider |
| `web/src/app/api/providers` | account connections (GET, POST, DELETE) and `test` |
| `web/src/components/chat/models-settings.tsx` | Settings → Models |
