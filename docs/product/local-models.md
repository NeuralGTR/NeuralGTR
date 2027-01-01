# Local models

Status (2026-12-18): **released** in the desktop app ([desktop.md](desktop.md)).

Models that run on the user's own computer in the desktop app: finding and downloading them, the bundled llama-server
and the MLX engine, loading and unloading, the speed check, the local API for other apps, and running the same models on
a server without the app.

## Contents

- [Overview](#overview)
- [Best setup for this computer](#best-setup-for-this-computer)
- [Context and memory](#context-and-memory)
- [Loading and unloading](#loading-and-unloading)
- [Faster replies](#faster-replies)
- [Images](#images)
- [Speech, transcription and decisions](#speech-transcription-and-decisions)
- [Your own models](#your-own-models)
- [Speed check](#speed-check)
- [Models you already have](#models-you-already-have)
- [A local API for other apps](#a-local-api-for-other-apps)
- [Running on a server](#running-on-a-server)
- [Starting a coding tool on your local models](#starting-a-coding-tool-on-your-local-models)
- [Importing Safetensors weights](#importing-safetensors-weights)
- [The MLX engine](#the-mlx-engine)
- [The bundled llama-server](#the-bundled-llama-server)
- [Faster GPU engines](#faster-gpu-engines)

## Overview

**Settings → Models → On this computer** (desktop only; the tab the desktop app opens Models on;
`app/crates/ngtr-app/src/local_models_view.rs`, `desktop/src/local-models.ts`, rules in `desktop/src/local-rules.ts`).
From top to bottom:

- **This computer:** its memory, GPU (Apple silicon's shared memory, or an NVIDIA GPU from `nvidia-smi`) and free disk
  space, read in the main process (`local-models:status`). Every size on the page is judged against it.
  Under it, on a computer with an NVIDIA or AMD GPU, the faster engine it could get ([Faster GPU engines](#faster-gpu-engines)).
- **Your models:** downloaded and added models, each with the maker's logo, its size, quantization and context, whether
  it is running, **Start** and **Stop**, **Faster replies** ([Faster replies](#faster-replies)), **Check speed**
  ([Speed check](#speed-check)) and remove.
- **Best setup for this computer** or **A better model for this computer:** one card with the model to get, its size
  and the faster engine when there is one, and **Set it up** ([Best setup for this computer](#best-setup-for-this-computer)).
- **Unload unused models:** after 5, 15, 30 (the default) or 60 minutes, or never.
- **Context length:** **Automatic** (the default) or 8K to 256K tokens for every local model
  ([Context and memory](#context-and-memory)).
- **Models folder:** where downloads and imports are saved, with **Change**, **Show** and **Use default**
  ([The models folder](#the-models-folder)).
- **Local Anywhere** and **Local API for other apps:** these models from your other devices
  ([Local Anywhere](local-anywhere.md)) and from other programs on this computer
  ([A local API for other apps](#a-local-api-for-other-apps)), both on until turned off.
- **Already on this computer:** models Ollama or LM Studio have here, with **Use**
  ([Models you already have](#models-you-already-have)).
- **Recommended for this Mac / computer:** the recommended list ([The recommended list](#the-recommended-list)), each
  shown at the size this computer would get, with the memory it needs and, where we have run it, its result on our
  scoreboard ([scoreboard.md](scoreboard.md#local-models)). Ones that run well here are marked **Recommended**. **Get** downloads
  it and starts it.
- **Find a model:** a Hugging Face search for GGUF chat models, most downloaded first (`local-models:search`), and on
  Apple silicon for MLX ones ([The MLX engine](#the-mlx-engine)). Any model in these formats can be found and run,
  community fine-tunes included. NeuralGTR doesn't host or change them, and the page says to check each model's license.
  **Get** picks the size, and **Sizes** lists every quantization (`local-models:files`). Gated models say they need
  their terms accepted on Hugging Face.
- **Import Safetensors weights:** a model published only as Safetensors weights, converted and made smaller here
  ([Importing Safetensors weights](#importing-safetensors-weights)).
- **Add from a file or a link:** pick a `.gguf` on disk (it stays where it is), or paste a Hugging Face link to one.

**Hugging Face mirrors:** when the app is started with `HF_ENDPOINT` set to an `https://` origin (for example a Hugging
Face mirror behind a firewall), the search, the file lists and the downloads use it instead of `https://huggingface.co`,
and pasted links on the mirror are accepted too (`hfOrigin`). A value with a path, query, fragment or credentials is
ignored.

Choosing the size (`pickQuant`): Q4_K_M, or Q5_K_M / Q6_K / Q8_0 when that needs at most half the room that fits.
Otherwise the best quantization that fits, otherwise the smallest. Full-precision files are used only when there is
nothing else. Split files download as one model. A repository's image encoder and imatrix files (`mmproj` or
`imatrix` anywhere in the name, `notAModel`) are never offered as a size, and a file or link to one is refused: llama-server
can't run them on their own (an encoder comes with its model, [Images](#images)). Such files that no model uses, which an
older build saved in `<userData>/models` as if they were models, are deleted when the app next reads its models
(`removeLeftovers`).

Downloads run in the main process (`desktop/src/local-download-machine.ts`), one at a time, only from
`https://huggingface.co` / `hf.co`. The page names a repository and a file, never a path. A download is saved in
the models folder (`<userData>/models` unless another is set, [The models folder](#the-models-folder)) and shows its
progress, with **Cancel** ([How a download connects](#how-a-download-connects)). When a download fails, the reason is said in plain words (gated, not found, rate limited, disk
full).

### How a download connects

A server like Hugging Face's gives each connection only so much. On a 1 Gbps line, one connection brought about 24 MB/s,
two 47, four 71 and six no more than four (measured on 2026-12-30). So `desktop/src/local-fetch.ts`, which the app and
`ngtr models pull` share, fetches a file of 64 MB or more over **four connections at once**; the files of a model still
come one after another. A model of 1 GB took 18 seconds instead of 39 that way.

- **Pieces:** the file is fetched in pieces of up to 128 MB (at least four), in order, each written to its place in the
  one `<name>.part`, which gets its name when all of it is there.
- **Only where the server can:** one byte is asked for first. The answer must be a 206 with the right range, the size
  that is expected and a strong `ETag`. If it isn't, the file comes in one request, as smaller files do.
- **Never two files in one:** every piece must have the same range, size and `ETag`. When the file changes on the way, or
  the server stops giving ranges, the download starts over in one request.
- **A piece that breaks off** (the connection drops, or gives nothing for 30 seconds, or the server is busy) is asked
  for again up to three times, a few seconds apart, from where it stopped. After a minute without data on any
  connection the download fails.
- **Cancel, a failure and closing the app end the download**, and the next one starts from the beginning. Going on with
  one later isn't there: it would need the finished pieces and the `ETag` kept beside the file, and a rule for
  when unfinished files, which can be tens of GB, are deleted.

Proxies and certificates work as for every other request
([Corporate networks](../operations/corporate-networks.md)).

### The models folder

Models are large, so you can keep them on another disk. **Models folder** in Settings → Local models shows where new
downloads and imports are saved. **Change** opens the system's folder dialog (`local-models:choose-folder`; the page
never sends a path), **Show** opens the folder in Finder or Explorer, and **Use default** goes back to
`<userData>/models`. The free space the app checks before a download is the chosen folder's disk.

- **Models you already downloaded stay where they are** and keep working: the list keeps each model's own path. Move
  them yourself if you want them in the new folder, then add them again with **Add from a file**.
- **A folder must be one the app can write in**; one it can't is refused with the reason, and the folder before stays.
  It can't be changed while a download or an import runs.
- **Your own files are safe in it.** Removing a model deletes only files the app downloaded or made, in a folder it
  saved models in (`local-settings.json` keeps the list). A `.gguf` of your own in the chosen folder, added with
  **Add from a file**, stays on disk when removed, and the clean-up of old image add-ons only looks in the default folder.

## Best setup for this computer

Picking a model, its size and the engine to run it with is the hard part for most people, so the page does it for them
(`setupPlan` in `web/src/lib/models/local-setup-machine.ts`, run by `web/src/hooks/use-local-setup.ts`, the card in `app/crates/ngtr-app/src/local_models_view.rs`):

- **With no model to chat with yet**, the card shows the top recommendation for this computer: the highest-ranked model
  on the list that runs well here, at the size `pickQuant` chooses ([What is recommended](#what-is-recommended)).
- **With models already here**, it shows a model only when the list has one ranked above every recommended model the
  user has, that fits and isn't downloaded (`betterPick` in `web/src/lib/models/local-catalog.ts`). Models that aren't on
  the list (found on Hugging Face, added from a file) never make it suggest anything. **Not now** hides that model for
  good on this computer; a later, better one shows again.
- **Set it up** does every step in order and shows which one runs: the faster GPU engine when this computer would get
  one and it isn't installed or is out of date ([Faster GPU engines](#faster-gpu-engines); if it fails the setup goes on
  with the bundled build), the download, starting the model, and a [speed check](#speed-check). It ends with the
  model's measured speed here, or says which step stopped and why, with **Try again**. Cancelling the download from the
  download panel ends it too.

### What is recommended

`suggestions` in `desktop/src/local-rules.ts` marks a model as recommended when all of this holds, and the one with the highest rank is the pick of
the setup, the first start and this card:

- **It fits in memory** with room for the system ([Context and memory](#context-and-memory)): in a separate graphics card's own, or in the computer's
  where there is no card or it is too small for every model on the list. A card with less than 3 GB of its own counts as none; that is what a
  built-in one keeps for itself.
- **It fits on the disk**, with 1 GB to spare. A smaller size is taken when only that one fits.
- **It isn't slow without a graphics card.** For each word, a model reads all of itself from memory, which gives some 40 GB a second in ordinary
  computers. So one that reads more than 4 GB a word isn't recommended there. A mixture of experts reads only a part (`reads` in the list, taken from
  the files' headers), which makes the larger ones quick for their size.

When nothing on the list passes, the first start says whether memory or disk space is missing and recommends the hosted models
([First run](desktop.md#first-run)). The user can still get any model.

The graphics card comes from `nvidia-smi`, Linux's `/sys/class/drm` (AMD), or on Windows the driver's entry in the registry (any maker). A card that
none of them shows, such as Intel's on Linux, counts as none.

Status (2026-12-31): tried for real on a Mac with 16 GB only. Other computers are tested by their figures (`local-rules.test.ts`).

### The recommended list

The recommended models are a list the website serves at `/updates/desktop/local-models.json`
(`web/src/app/updates/desktop/local-models.json/route.ts`), next to the update feed, so new models can be recommended
without a new release. The list (`BUNDLED_CATALOG` in `web/src/lib/models/local-catalog.ts`) has, for each model: its
Hugging Face repository, name, rank (higher is better), the sizes it comes in, what a mixture of experts reads for each word (`reads`), the day it was
added and, where measured, its scoreboard result. Today it holds Qwen3.5 2B, 4B and 9B, Gemma 4 12B, gpt-oss 20B, Qwen3.8 27B, Qwen3.6 35B A3B and
Qwen4 35B A3B (all Apache-2.0). To recommend a new model, add its row with a higher rank and bump `updated`.

The app keeps a copy built in and checks for a newer one 30 seconds after it starts and then at most once a day
(`desktop/src/local-catalog.ts`). The request is a plain GET with nothing about the computer or the user in it; which
models fit is worked out on the computer. A list that fails the checks (`catalogFrom`: dates, repository ids, names,
quantizations and sizes, at most 40 rows) is ignored, and so is one older than the copy it has. It is kept in
`<userData>/local-catalog.json`. When a new list makes a better model fit for this computer, the app says so once in a
system notification; clicking it opens **Settings → Models → On this computer**.

## Context and memory

The app reads a GGUF file's header (`desktop/src/gguf.ts`; an MLX model's `config.json`) for the context the model was
trained for and what each token of context costs in memory, layer by layer, so sliding-window and hybrid models aren't
counted as if every layer kept everything. With that (`needFor` in `desktop/src/local-rules.ts`):

- **What a model needs** is its weights, its context cache and 0.8 GB of working buffers. Before a download, when there
  is no header to read, it is the file's size × 1.1 + 1.5 GB.
- **What it may take** (`memoryBudget`) is 60% of memory on Apple silicon (70% above 36 GB), 90% of a separate GPU's
  memory, or 60% of memory on the CPU.
- **Whether it fits** (`fitOf`) is judged with 16K of context. Past the budget it is **tight** while it still runs (85%
  of memory on Apple silicon, spilling from a GPU into memory, 80% on the CPU). Too little disk space is called out too.
  A model that won't fit is never blocked: it shows **May be slow** or **May not fit**, with how much it needs. Before
  downloading one that **May not fit** (from any **Get** button or a pasted link), the app asks in a native dialog
  (**Download Anyway** or **Cancel**), since it would most likely fail to load.
- **The context it runs with** (`contextFor`) is the largest that fits the budget, up to 64K (128K with more than 24 GB to
  spend) and never more than the model was trained for; 8K at the least. When the header can't be read it is 32K.
  **Context length** in Settings overrides it for every model with 8K, 16K, 32K, 64K, 128K or 256K (`chosenContext`),
  still never more than a model was trained for; a larger one needs more memory and may not fit. Changing it stops
  models that aren't answering, so they start again with the new length.
- **The GPU** gets as many layers as its free memory holds and the rest run on the CPU, decided by llama.cpp at each
  start (its `--fit`, on by default). A model larger than the GPU is slower instead of failing.
- The context cache is kept at `q8_0`, about half the memory of the default with no measurable loss.

## Loading and unloading

Picking a local model is all it takes. Every downloaded model that should run here is in the picker as one of this
device's connections, **This Mac: name**, whether or not it is loaded, and a message to it loads it first (the chat says
so while it waits). Chats, Code, automations and a paired phone all work the same way, because the loading happens below
them, in one loopback address for every local model: the gateway (`desktop/src/local-runner.ts`, its lifecycle the pure
machine in `local-run-machine.ts`).

- **The chosen model loads when the window opens**, if it is a local one and nothing else is loaded, so the first message
  doesn't wait for it. Picking another local model loads that one at once, too. **Load the model automatically** changes
  that to only when you pick one, or only when you send a message, and **Load automatically in** keeps it to chats or to
  Code (both by default; `web/src/lib/models/local-load.ts`). A message always loads its model.
- **It reads a chat's instructions ahead.** Before the user's words, a chat sends about 5,000 tokens: the app's
  instructions and the tools it offers. A local model takes seconds to read them (over 5 of the 6 seconds of a first reply on
  a 2B model on an M4), then reuses them in every new chat. So once the model is loaded and chats are on screen, the app
  has it read them straight away (`web/src/lib/models/read-ahead.ts`, `hooks/use-read-ahead.ts`), and again only when they
  change: a tool turned on, another project, new memories. Chat MCP servers start then, too, since their tools are part of
  it. The header says **Getting ready…** until that is done, and a message sent meanwhile waits for it. Nothing is saved in
  the chat. Code's instructions are the project's own, so a Code session's first message still reads them.
- **The app's own instructions are read once**, and kept on disk for the next time the model loads
  ([Instructions kept on disk](#instructions-kept-on-disk)).
- **A loaded model stays ready.** macOS lets go of a model's GPU memory about three minutes after its last use, so the
  next message read it all in again; llama-server is told to keep it for as long as the model stays loaded
  (`GGML_METAL_RESIDENCY_KEEP_ALIVE_S`, `residentEnv` in `desktop/src/local-rules.ts`).
- **The wait line says what is happening:** loading the model, only while the app says it isn't loaded (whether a chat or
  Code used it last), or how much of the instructions and messages it has read ([Waiting](web.md#waiting)).
- **Several at once.** Models stay loaded side by side while they fit the memory budget together. When one more doesn't,
  those not answering are unloaded, the longest unused first, and only as many as it takes. If everything in the way is
  answering, the request says so instead of cutting a reply off.
- **Idle models are unloaded** after 30 minutes, or the time set under **Unload unused models** (5 minutes to an hour, or
  never; `<userData>/local-settings.json`); the next message loads
  them again.
- **Start** and **Stop** do it by hand. A model that may not fit is only loaded that way, and joins the picker then.
  A model you start or **Get** becomes the picked one once it runs (`startLocalModel`, `takeStartedModel` in
  `web/src/lib/models/local-models.ts`).
- **Who may use the gateway.** It listens on 127.0.0.1 and answers only with a secret made at each launch, which goes to
  the app's own window as the connection's key. A web page or another program on the computer can't load a model through
  it or read its answers. llama-server gets the same secret. A request body is capped, and the model's name in a
  request is looked up in the app's list, never used as a path.

Local models come first in the picker and the first of them is the default for new chats; Code keeps its own default,
and a model the user picked still wins. The picker also offers models that aren't set up yet
([Model picker](web.md#model-picker)).

**Running models in the header:** while a local model runs or downloads, the chat header shows **N models running**
(`app/crates/ngtr-app/src/running.rs`). Its menu lists them with **Stop** and **Stop all**, the download's
progress, and **Manage local models**, which opens this tab. Models stop when the app quits.

**From your phone or another browser:** [Local Anywhere](local-anywhere.md), on by default, lets browsers you connect use
these models. The desktop app shares its own models but can't use another computer's yet; the browser app can.

## Faster replies

**Speculative decoding** guesses several tokens at a time and lets the model check them in one step: the answers are the
same, the wait is shorter where guesses are right. It is on for every GGUF model and has a switch per model, **Faster
replies** (`llamaArgs`):

- **Text that repeats** what is already in the chat is guessed from it (`ngram-mod`). It needs no extra model and costs
  almost nothing when there is nothing to repeat; edits and code gain most.
- **The model's own prediction layers (MTP)**, when it has them in its file or as a file beside it in the repository
  (downloaded with the model). Used only with a GPU and where they fit the memory beside the model; without either, only
  the first kind runs.

Measured on a Mac with an M4 and 16 GB, Qwen3.5 4B at 4 bits, tokens per second (2026-12-10, one run each, so a
difference of a token or two means nothing):

| | Prose | Editing a text it was given | After a long prompt |
| --- | --- | --- | --- |
| llama.cpp, off | 25.5 | 25.2 | 25.1 |
| Repeats only | 26.1 | 50.9 | 24.9 |
| MTP only | 30.2 | 45.9 | 24.2 |
| **Both (what the app uses)** | **31.4** | **72.8** | 21.8 |
| MLX | 30.4 | 27.6 | 26.6 |

Editing is almost three times as fast; prose gains about a fifth; right after a long prompt the guesses cost a little
more than they save.

## Images

A local model reads pictures when its **image encoder** is loaded beside it (llama.cpp calls it a vision projector,
`mmproj`; `llamaArgs` passes `--mmproj`). Then it is marked **Images** in the picker, and chats, Code and the local API
send it pictures like any other model that sees.

- **Downloads** bring the encoder along when the repository has one and the model fits this computer as well with it as
  without (`encoderFile`: the model's own folder first, F16 before BF16 and Q8_0). It is saved under the repository's name,
  since most are called `mmproj-F16.gguf`, and two sizes of one model share it. Its size counts in the fit and the context.
- **Get image input**, in **Your models** and in the picker, downloads it for a model you already had. A repository
  without one says the model reads text only.
- **Reads images** turns it off per model, for the memory it takes (often about 1 GB).
- **Ollama's and LM Studio's models** use the encoder those apps have. A file you add yourself uses one in the same folder
  when it was made for that model: both headers must name the same vector size.
- The MLX engine reads text only here (`mlx_lm.server`), and so do models imported from Safetensors.
- What this computer knows wins over the model catalog (`vision` on the connection), so a model without its encoder isn't
  sent pictures because others of its family see. The local API lists it as `architecture.input_modalities`.

## Speech, transcription and decisions

Some models do one job other than chatting. They sit in **Your models** with a badge for it, never in the chat picker,
and run on the bundled llama-server on every system:

| Badge | What it does | Path in the local API |
| --- | --- | --- |
| **Speaks** | Reads text aloud | `/v1/audio/speech` |
| **Transcribes** | Writes down speech | `/v1/audio/transcriptions` |
| **Decides** | Answers yes or no, picks a label or gives a score, with the probability of each | `/v1/systemone` |
| **Embeddings** | Turns text into vectors for search | `/v1/embeddings` |

- **Getting one:** **Speech, transcription and decisions** lists some to start from with their size and license
  (`SPECIALISTS` in `web/src/lib/models/local-jobs.ts`), and **Find a model** searches by job. Hugging Face has no task for
  decision models, so those are only in the list, or added by link or file.
- **What a model can do is read from its files** (`jobsOf` in `desktop/src/local-jobs.ts`), never from its name: the
  header of the model and of the encoder that comes with it. A chat model whose encoder hears also answers
  transcriptions. A speech model needs its second file, so a repository without one is refused with the reason.
- **Try it**, on the model's row (`app/crates/ngtr-app/src/speech_trial.rs`): type a sentence and hear it, in any voice
  the model has; record or choose a file and read it; or give a text and questions and see each answer's probability.
- **NeuralGTR's own voice features** can use them, each by a switch under **Try it**: **Read aloud and talk with this
  voice** ([voice mode](web.md#voice-mode) and **Read aloud**), and **Use it for voice input**
  ([voice input](web.md#voice-input)). Without one, the small built-in engines do it. Removing the model goes back to them. A recommended model that reads only English (Kokoro) leaves
  replies in other languages to the system's voice (`reads` in `SPECIALISTS`).
- **In the local API**, a voice the model doesn't have is an error, except OpenAI's own names (`alloy` and the rest),
  which many tools send by default: the model's own voice speaks then. Speech comes as `wav` (the default) or `pcm`, since
  the engine writes no MP3.
- The page asks the main process (`local-models:speak`, `:transcribe`, `:decide`; `desktop/src/local-use.ts` checks the
  input), which goes through the gateway, so a model loads when it is used and is unloaded like any other. Text and
  recordings stay on the computer and aren't kept.
- MLX's server does none of these; its models only chat.

## Your own models

**Your models → Create your own model** makes a model of your own from one on this computer: a name, instructions, and
optionally an adapter and settings. It is listed by its name in the model picker and in the local API, and answers with
them everywhere: chats, Code, other apps and `ngtr models serve`.

| Field | What it does |
| --- | --- |
| **Based on** | The model it runs. Any chat model here, GGUF or MLX; never another of your own |
| **Instructions** | Come before whatever the chat or app sends as its own, and both hold. Up to 32,000 characters |
| **Adapter (LoRA)** | A small fine-tune of that base in GGUF, with its **Strength** (0 to 2, 1 as trained). GGUF bases only |
| **Settings** | Temperature, top P, top K, min P, repeat penalty and the longest reply, for requests that don't set them |

- **In the app's chats**, its temperature and longest reply count before the app's general ones; what you set for that model
  in **Settings → Models** counts before both. Anthropic's format always names a longest reply, so the model's isn't used there.
- **No second copy in memory.** Without an adapter, its base's engine answers for both, so switching between them loads
  nothing. With one it has an engine of its own. Speed, images and **Faster replies** are the base's.
- **The adapter is copied** into `<data>/adapters` after its header is checked: a LoRA, for the base's kind of model. The copy
  is deleted with the last model that uses it. A base that one of your own models uses can't be removed before it.
- **Save to share** writes one `.ngtrmodel` file (a zip: `model.json` and the adapter) with the instructions, settings and
  the base's name. The base isn't in it. **Open a shared model** shows everything in the editor before anything is saved,
  and offers to download the base when it isn't here.
- **From a terminal:**

```bash
ngtr models create 'Support writer' --from qwen3.5-4b --system-file support.txt --set temperature=0.4
ngtr models create 'Our style' --from qwen3.5-4b --adapter style.gguf --strength 0.8
ngtr models share support-writer --out support-writer.ngtrmodel
ngtr models create --file support-writer.ngtrmodel
```

They are kept in `<data>/local-custom.json`, apart from the list of downloaded models, so a missing base never loses what
you wrote (`desktop/src/local-custom.ts`, `web/src/lib/models/local-custom.ts`).

## Speed check

**Check speed** under a model in **Your models** measures it on this computer, in tokens a second
(`local-models:speed`; `desktop/src/local-speed.ts`): **Reads** for the prompt and **writes** for the answer, shown under
the model with the day it ran. Use it to compare sizes, engines or **Faster replies** on and off.

- The model is loaded first, so loading time isn't counted. Then a request goes through the gateway like a chat's: a
  prompt of about 850 tokens that starts with something new each time (no prompt cache answers it; `cache_prompt: false`
  for llama-server too), then 128 tokens written.
- llama-server's own timings are used when it sends them; otherwise (MLX) reading is the time to the first token and
  writing the time after it, from the token counts at the end of the stream. On llama-server the two agree within 1%.
- The result is kept with the model (`speed` in `<userData>/local-models.json`) and dropped when **Faster replies** is
  switched, since it measured the other way of writing. A check that hasn't finished after 3 minutes ends with a message.
- It records the engine it ran on (`engine`: the bundled one, a GPU engine's name, or MLX), and the last result on each
  engine is kept too (`speeds`): with a GPU engine installed, a model shows what the other engine wrote, so the
  difference is on the page ([Faster GPU engines](#faster-gpu-engines)).
- Measured on a Mac with an M4 and 16 GB, Qwen3.5 2B at 8 bits (2026-12-11): about 1,000 tokens a second reading, 50 to
  80 writing.

## Models you already have

**Already on this computer** lists what Ollama and LM Studio have downloaded (`desktop/src/local-found.ts`), and **Use**
adds one to your models. The file is used where it is: nothing is copied, changed or deleted, and removing the model here
only takes it off the list.

- **Ollama:** `OLLAMA_MODELS` when set, `~/.ollama/models`, and the Linux service's `/usr/share/ollama/.ollama/models` when
  it is readable. Models whose weights aren't one GGUF file are left out. Some are packed for Ollama's own engine and
  llama.cpp can't read them; starting one says so.
- **LM Studio:** the folder set in its settings, `~/.lmstudio/models` and `~/.cache/lm-studio/models`, GGUF and MLX.
- The page gets an id for each, never its path.
- The first run and the picker offer them before a download.

## A local API for other apps

**Settings → Models → On this computer → Local API for other apps** (`desktop/src/local-api.ts`, rules in
`local-api-rules.ts`, `app/crates/ngtr-app/src/local_api_settings.rs`) lets editors and coding tools on this computer use
your local models. It is on from the first start until turned off (owner, 2026-12-31), and answers at `http://127.0.0.1:11800/v1` (the port can be changed) in
two formats, and a request that names a model loads it, as a chat's does
([Loading and unloading](#loading-and-unloading)):

| Path | Format |
| --- | --- |
| `GET /v1/models` | OpenAI's list, with the paths each model answers (`endpoints`), or Anthropic's when the request has `anthropic-version` |
| `POST /v1/chat/completions`, `/v1/completions`, `/v1/responses` | OpenAI-compatible |
| `POST /v1/messages`, `/v1/messages/count_tokens` | Anthropic-style |
| `POST /v1/embeddings` | OpenAI-compatible, from an embedding model |
| `POST /v1/audio/speech` | OpenAI-compatible, from a speech model: `wav` or `pcm` |
| `POST /v1/audio/transcriptions` | OpenAI-compatible (a form with `file`), from a model that transcribes: `json` or `text` |
| `POST /v1/systemone` | llama.cpp's own format for typed questions, from a decision model |

The model name is a model's id from **Your models**. Every path goes to the model's engine through the gateway
(`refusal` in `desktop/src/local-runner.ts` says which model answers which path, in words when it can't):

- **llama-server** answers them all for chat models.
- **MLX models** answer everything but `/v1/responses`. MLX's server speaks only OpenAI's chat format, so the gateway
  translates Anthropic-style requests for it (`desktop/src/local-anthropic.ts`): the system prompt, images, tools and
  tool results, and the stream's events (text, thinking, tool calls, the usage at the end). `count_tokens` asks the
  engine for one token and reads how long the prompt was. MLX runs no embedding models.
- **Embedding models** answer `/v1/embeddings` only. A GGUF whose header says how its vectors are pooled, or whose
  architecture can only encode (BERT and its kind), is one (`embed` in `desktop/src/gguf.ts`): llama-server runs it with
  `--embeddings`, reading each input in one batch, with no more context than it was trained for. Such models show
  **Embeddings** in **Your models**, have no speed check, and are never in the chat picker. Get one with **Find a
  model → Embeddings**, or add the one Ollama or LM Studio has ([Models you already have](#models-you-already-have)).
- **Models that speak, transcribe or decide** answer the paths of their job
  ([Speech, transcription and decisions](#speech-transcription-and-decisions)).

**Pointing a tool at it** is one copy: the section shows the address and the key, and two blocks to paste,
`OPENAI_BASE_URL` / `OPENAI_API_KEY` for OpenAI-compatible tools (embeddings too) and `ANTHROPIC_BASE_URL` /
`ANTHROPIC_API_KEY` for Anthropic-style ones, with a line on which models answer what. `ngtr launch` does it for the
common coding tools in one step ([Starting a coding tool on your local models](#starting-a-coding-tool-on-your-local-models)).

**Who may call it** (checked on every request, in this order, `check` in `local-api-rules.ts`; everything else is refused):

- **This computer only.** It listens on 127.0.0.1, never on the network.
- **No web page, unless you list it.** A request whose `Host` isn't `127.0.0.1`, `localhost` or `[::1]` with the port is
  refused, so a page can't reach it through DNS rebinding. A request a browser sends from a page carries an `Origin`; only
  pages listed under **Web pages that may call it** (exact origins, no wildcards, none by default) are answered and told
  they may read the answer (CORS). Programs send no `Origin`.
- **Only with the key.** `Authorization: Bearer <key>` or `x-api-key: <key>`, compared in constant time. The key
  (`ngtr-local-` and 32 random bytes) is made at the app's first start and kept, with the other settings, in
  `<userData>/local-api.json` encrypted with the system keychain; without a keychain it stays off and can't be turned on. Settings that can't be read count as off. **New key**
  makes another, and the old one stops working at once. Anyone with the key can use your local models from this
  computer, as the section says.
- **The caller's key never reaches the engine.** The API passes the body to the gateway with the gateway's own secret
  ([Loading and unloading](#loading-and-unloading)); headers other than the content type stay behind. Bodies are capped
  as the gateway's are.
- A port already in use says so in the section and nothing listens elsewhere; changing the port moves it.

## Running on a server

Status (2026-12-18): **built**, tested on macOS and in CI; the Docker image is built in CI. Not yet run on a real Linux
server with a GPU.

The same local models run without the desktop app, on a Linux server, a computer without a screen or in a container, for
the people and programs that use it: `ngtr models serve` (`desktop/cli/local-models.ts`). It is the app's own code, not a
copy: the model list, choosing a size, downloads, the context each model gets, loading on request and unloading idle
models live in `desktop/src/local-core.ts`, which the desktop app (`local-models.ts`, its window and keychain around it)
and `ngtr` both import. In front of it is the local API ([A local API for other apps](#a-local-api-for-other-apps)) with
the same paths, formats, key and origin rules.

```bash
ngtr models pull ggml-org/Qwen3.5-4B-GGUF       # the size this computer fits, as Get picks it in the app
ngtr models serve                              # http://127.0.0.1:11800/v1, every pulled model, loaded on request
```

| Command | What it does |
| --- | --- |
| `ngtr models serve` | The local API on `127.0.0.1:11800`. Options below; `--help` lists them. |
| `ngtr models pull <repo or link>` | Downloads a model from Hugging Face: a repository (`--file <file>` picks a size; otherwise the one the app would pick) or a link to a `.gguf`. One too big for this computer is asked about, or refused without a terminal unless `--force`. |
| `ngtr models search <words>` | Hugging Face's GGUF chat models, most downloaded first, with the size each would get here. |
| `ngtr models local` | The pulled models: id (what a request's `model` names), size, quantization, whether it fits. |
| `ngtr models local remove <id>` | Removes one; a downloaded file is deleted, a file of your own stays. |
| `ngtr models local key [--new]` | Shows the key; `--new` makes another and the old one stops working once the server restarts. |

A pull while the server runs is picked up by its next request: the list is read from disk each time.
`ngtr`'s own chats and Code on the same computer use these models too, as **This computer**, with the server's key
([Local models in ngtr](code.md#local-models-in-ngtr)).

**Where things are:** the data folder (`--data`, else `NEURALGTR_DATA`, else `~/.neuralgtr/local`) holds `models/` (or the
folder named by `folder` in `local-settings.json`, [The models folder](#the-models-folder)), the
list (`local-models.json`), the settings (`local-settings.json`) and the key (`api-key`). The engine is llama-server:
`NEURALGTR_LLAMA_SERVER`, else one on `PATH` or where Homebrew and packages put it. The Docker image carries the build
the app bundles ([The bundled llama-server](#the-bundled-llama-server)). MLX models are the desktop app's only: the server
runs GGUF.

**Options** (each also an environment variable, for a service or a container):

| Option | Variable | Default |
| --- | --- | --- |
| `--host <address>` | `NEURALGTR_HOST` | `127.0.0.1` |
| `--port <port>` | `NEURALGTR_PORT` | `11800` |
| `--allow-network` | `NEURALGTR_ALLOW_NETWORK=1` | off |
| `--origin <origin>` (repeat) | `NEURALGTR_ORIGINS` (comma-separated) | none |
| `--idle-minutes <n>` | `NEURALGTR_IDLE_MINUTES` | 30; `0` keeps models loaded |
| `--data <folder>` | `NEURALGTR_DATA` | `~/.neuralgtr/local` |

**Who may call it** (`serverSettings` and `check` in `desktop/src/local-api-rules.ts`; everything else is refused):

- **This computer only, by default.** It listens on `127.0.0.1`. Another address (`0.0.0.0`, a LAN or VPN address) is
  refused unless `--allow-network` is given too: one flag can't open it by mistake. On loopback, a `Host` that isn't a
  loopback name is refused, as in the app (DNS rebinding); on another address any `Host` is accepted and the key is what
  guards it.
- **Always the key.** Made on first start (`ngtr-local-` and 32 random bytes), written to `<data>/api-key` readable by
  its owner only (`0600`). The server refuses to start if others can read the file, as SSH does with keys. It is never
  printed by `serve` or written to a log; `ngtr models local key` shows it when you ask. Compared in constant time.
- **Pages only when listed.** A browser request carries an `Origin`; only exact origins given with `--origin` are
  answered and told they may read the answer (CORS). A bad origin stops the server from starting rather than being
  dropped.
- **The engine is never reachable around it.** As in the app, models run behind the gateway on loopback with a secret
  made at each start ([Loading and unloading](#loading-and-unloading)); the caller's key never reaches the engine.
- **Plain HTTP.** For use beyond a trusted network, put it behind a reverse proxy with HTTPS (Caddy, nginx) or a VPN,
  as with any model server. Logs name the model loaded or unloaded and failures, never a request's text or a key.

**As a service** (`deploy/local-models/neuralgtr-models.service`): a systemd unit that runs `ngtr models serve` as its own
user with the data in `/var/lib/neuralgtr-models`, restarts it, and locks it down (`NoNewPrivileges`, `ProtectSystem=strict`,
`ProtectHome`, `PrivateTmp`, only its data folder writable). Install `ngtr` (`npm install -g @neuralgtr/ngtr`), then:

```bash
sudo useradd --system --home /var/lib/neuralgtr-models --create-home neuralgtr-models
sudo cp deploy/local-models/neuralgtr-models.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now neuralgtr-models
sudo -u neuralgtr-models ngtr models pull ggml-org/Qwen3.5-4B-GGUF --data /var/lib/neuralgtr-models
sudo -u neuralgtr-models ngtr models local key --data /var/lib/neuralgtr-models
```

**In Docker** (`deploy/local-models/Dockerfile`, built from the repository's root): Ubuntu with Node, `ngtr` built from
this repository and the pinned llama-server, running as a user without privileges, the data in the `/data` volume.
Inside the container it listens on every address (the container's own network), so publish the port on loopback
unless the network should reach it:

```bash
docker build -f deploy/local-models/Dockerfile -t neuralgtr-models .
docker run -d --name neuralgtr-models -v neuralgtr-models:/data -p 127.0.0.1:11800:11800 neuralgtr-models
docker exec neuralgtr-models ngtr models pull ggml-org/Qwen3.5-4B-GGUF
docker exec neuralgtr-models ngtr models local key
```

A GPU reaches the container's Vulkan build with `--device /dev/dri` (AMD, Intel). CI builds the image on every change to
it (`.github/workflows/ci.yml`, **Local models image**); it isn't published to a registry yet.

## Starting a coding tool on your local models

In the desktop app, **Settings → Models → On this computer → Use your models in other apps** lists the tools, each
with its command to copy (`app/crates/ngtr-app/src/local_api_settings.rs`). `ngtr launch <tool>` starts another coding
tool on this computer with its address, key and model set to one of your local models, through [the local
API](#a-local-api-for-other-apps) (`desktop/cli/launch.ts`; what each tool is started with is
`desktop/cli/launch-tools.ts`, tested as one table; the list of tools is `web/src/lib/models/launch-tools.ts`, shared
by `ngtr` and the desktop app). Nothing is written to the tool's own settings files: everything is in the environment
and the arguments of that one run, so your setup of the tool is never changed and there is nothing to undo. Some tools
take a model for one run only from a file they are given by name; that file is `ngtr`'s own, in a temporary folder
only you can read, holds the key's variable and never the key, and is deleted when the tool ends.

`ngtr launch` alone shows them all to pick from with the arrow keys: the ones you have first, what each one is, and the
model it would get. A line at the top says whether the local API is on, or how to turn it on, and a missing tool shows
how to get it. Without a terminal to pick in, name the tool.

```bash
ngtr launch                             # pick one from the list
ngtr launch claude                      # Claude Code on a local model
ngtr launch codex --model qwen3.5-9b    # Codex CLI on this model
ngtr launch aider -- --no-auto-commits  # after --: the tool's own arguments
ngtr launch openclaw -- "fix the tests" # OpenClaw runs one task
ngtr launch vscode                      # VS Code here; pick the model in Chat
ngtr launch env -- my-tool --flag       # any program that reads OPENAI_* or ANTHROPIC_* variables
ngtr launch claude --dry-run            # print what it would run, the key shown as <key>
ngtr launch --list                      # the same list, printed
```

| Tool | `ngtr launch` | What it is started with (from each tool's own documentation; the first five checked 2026-12-18, the rest 2026-12-22) |
| --- | --- | --- |
| Claude Code | `claude` | `ANTHROPIC_BASE_URL` (without `/v1`), the key as `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_MODEL` and the opus, sonnet, haiku and subagent model variables all set to the model, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`; `ANTHROPIC_API_KEY` and the Bedrock, Vertex and Foundry switches taken out of its environment |
| Codex CLI | `codex` | `-c` overrides: a `neuralgtr` model provider at `/v1` with `wire_api = "responses"` and the key read from `NEURALGTR_API_KEY`, and the model |
| opencode | `opencode` | `OPENCODE_CONFIG_CONTENT`, an inline config merged over yours, with a `neuralgtr` OpenAI-compatible provider and the model (`--model` on version 1; the new format and `--standalone` on version 2, read from `opencode --version`) |
| Aider | `aider` | `OPENAI_API_BASE`, `OPENAI_API_KEY`, `--model openai/<id>` |
| Qwen Code | `qwen` | `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL` |
| Copilot CLI | `copilot` | `COPILOT_PROVIDERS_CONFIG`, a providers file for this run used instead of `~/.copilot/providers.json`, which gets the key with a command that prints `NEURALGTR_API_KEY`; `--model neuralgtr/<id>`; `COPILOT_OFFLINE=true`, so it needs no GitHub sign-in and sends GitHub no telemetry (GitHub's own features are off for the run) |
| Droid | `droid` | `--settings`, a file merged over your settings for this run, with the model as a custom model whose key is `${NEURALGTR_API_KEY}`; `droid -- exec "…"` works too. Droid may still ask for its own sign-in |
| Kimi Code | `kimi` | `KIMI_MODEL_NAME`, `KIMI_MODEL_API_KEY`, `KIMI_MODEL_PROVIDER_TYPE=openai`, `KIMI_MODEL_BASE_URL`, `KIMI_MODEL_CAPABILITIES`, `KIMI_MODEL_MAX_CONTEXT_SIZE`: a provider Kimi Code keeps in memory. The older Python `kimi-cli` has the same command and doesn't read them, so it isn't started |
| Pi | `pi` | `-e`, an extension for this run that registers a `neuralgtr` provider with the key read from `NEURALGTR_API_KEY`; `--provider neuralgtr --model <id>` |
| oh-my-pi | `omp` | The same with `-e` and `--model neuralgtr/<id>` |
| Poolside | `poolside` | `POOLSIDE_STANDALONE_BASE_URL`, `POOLSIDE_API_KEY`, `POOLSIDE_STANDALONE_MODEL`, `POOLSIDE_STANDALONE_CONTEXT_LENGTH`, `--model <id>` (the command is `pool`) |
| OpenClaw | `openclaw -- "<task>"` | `agent exec --config-override`, a `neuralgtr` provider merged over your config for one task and never saved, with the key as a reference to `NEURALGTR_API_KEY`; `--model neuralgtr/<id>`. One task at a time: its chat and its Gateway take no such option |
| DeepSeek Harness | `dsh` | `web --patch`, a config layer for this run with a `neuralgtr` provider (`apiKeyEnv`) and the model as the default; `dsh -- headless "<task>"` starts that profile instead. For this run it stands in for other providers you added on the Models page. Needs version 0.3 or later: before it, saved settings win over the layer |
| VS Code | `vscode` | The folder you are in, with nothing added to its environment (every terminal in it would inherit the key). The [NeuralGTR extension](vscode.md#local-models-in-vs-codes-chat) lists your local models in Chat |
| Any command | `env -- <command>` | `OPENAI_BASE_URL`, `OPENAI_API_BASE`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` and `NEURALGTR_API_KEY` |

- **The API and its key.** The local API must be on (**Settings → Models → On this computer → Local API for other
  apps**); when nothing answers, `ngtr launch` says where to turn it on. The app keeps the key encrypted with the
  system keychain, which `ngtr` can't open, so the first time `ngtr launch` asks you to paste it (unseen, only at a
  terminal), checks it against the API and keeps it in `launch.json` in ngtr's folder, readable only by you (`0600`).
  A key the API refuses later (after **New key**) is asked for again. `NGTR_LOCAL_API_KEY` is used instead when set,
  and is never written down; `NGTR_LOCAL_API_URL` names another port (only `http` on `127.0.0.1`, `localhost` or
  `[::1]` is accepted). `ngtr launch --forget` deletes the file.
- **The key is never printed** and never put in an argument (others on the computer can read a process's arguments):
  it goes only into the tool's environment. `--dry-run` shows it as `<key>`.
- **The model.** `--model <id>`, else the one that tool had last, else you pick from a numbered list when there are
  several (the first when not at a terminal). Only models that answer the tool's format are offered: the API's model
  list says which paths each model answers (`endpoints` in `GET /v1/models`), so an embedding model is never offered,
  and an MLX model isn't offered to Codex, which needs the Responses API. `NGTR_MODEL` (a server's model id) is not
  used here.
- **The context.** When the API says a model's context, Claude Code gets `CLAUDE_CODE_MAX_CONTEXT_TOKENS` and
  `CLAUDE_CODE_MAX_OUTPUT_TOKENS` (a quarter of the window, at most 32K; Claude Code's default room for its answer leaves
  nothing of a 32K window and it refuses every prompt), Codex `model_context_window`, and every other tool that takes
  them the model's context and that same room for its answer.
- **The tool runs** in the folder `ngtr` was started in, with your terminal; `ngtr` waits for it and ends with its exit
  code. A tool that isn't installed is named with where to get it; `ngtr` installs nothing.
- **Your own settings can win.** Claude Code applies the `env` block of `~/.claude/settings.json` over the environment
  it is started with; when that block sets the address, key or model, `ngtr launch` says so. Tools that only read a
  settings file (the Continue extension, other editors) aren't launched: paste the address and key from the settings
  section into them.
- **Checked** (2026-12-18): Claude Code 2.1 answered through `ngtr launch claude` from a stand-in for the local API
  (the key, the model, a 32K context). 2026-12-22: `ngtr launch vscode` was run with `code --version` only, and the
  files and their clean-up with scripts standing in for Copilot CLI, Pi, OpenClaw and DeepSeek Harness. Every other tool follows its documentation
  and is covered by the table tests; none was installed on the computer where this was written.

### Tools left out

`ngtr launch` never changes a tool's own settings files, and doesn't start a tool in another home folder either: it
would lose your sign-in, history and settings there. These tools can't be given a model any other way (checked
2026-12-22):

| Tool | Why | What it would need |
| --- | --- | --- |
| Cline | The address of a provider is only read from its saved providers (`cline auth … --baseurl` writes them) | A variable or an option for the address of one run |
| Muse | The address and the command that gives the key are only taken from its settings file; `-c` refuses them, and its documentation says to use separate settings and data folders | `-c`, or a variable, for the address and the key |
| Hermes | A custom address is set in `config.yaml`; the variables it also reads are replaced by its own `~/.hermes/.env`, so a chat could go to a cloud provider while `ngtr` says it is local | An option for one run that wins over that file |
| Claude desktop app | Another provider is set up inside the app, or by an organization | An option when the app is started |
| ChatGPT desktop app | It reads its providers from Codex's `config.toml`; no option for one run is documented | The `-c` overrides Codex CLI has |

You can still set these up yourself with the address and key from **Local API for other apps**.

## Importing Safetensors weights

A model published only as Safetensors weights (a new release, a fine-tune) is made into a GGUF on this computer with
llama.cpp's own tools: its converter makes a 16-bit GGUF, and `llama-quantize` reduces it to the size you pick
(`desktop/src/local-convert.ts`, rules in `local-convert-rules.ts`, the lifecycle in `local-convert-machine.ts`).

**In the desktop app:** **Settings → Models → On this computer → Import Safetensors weights**. Paste a model's name
(`owner/name`) or its Hugging Face link and press **Check**, or press **Import a folder…** and pick a folder of weights
in the system's dialog. The numbers below show before anything is downloaded; pick a **Size**, then **Import**. The
progress shows under it with **Stop**, and the finished model joins **Your models** like a download (removing it there
deletes the file). The import runs in the app's main process (`desktop/src/local-models.ts`, the page's side in
`app/crates/ngtr-app/src/local_import.rs`); the page names a repository and never a path, and a folder is only ever
picked in the native dialog. One import runs at a time.

**In a terminal:**

```bash
ngtr models import Qwen/Qwen3.5-4B                       # a Hugging Face repository, at Q4_K_M
ngtr models import ./my-fine-tune --quant Q6_K --out ~/models   # a folder on disk, another size and folder
```

- **Sizes:** Q4_K_M (the default), Q5_K_M, Q6_K, Q8_0, Q3_K_M, or F16 (the conversion itself, not quantized).
- **Before it starts** it says how many weights the model has, how much it downloads, how large the result will be,
  the free disk it needs at most (the download, the 16-bit conversion and the result side by side, with 1 GB to spare)
  and whether the result fits this computer ([Context and memory](#context-and-memory)). Too little disk refuses it; a
  model that may not fit is only said to be so.
- **Only data files are taken** from a repository, at its top level: `.safetensors` weights, `config.json` and the
  tokenizer's files. Python files and pickled weights (`.bin`, `.pt`), which can run code when loaded, are never
  downloaded, so a model only in those formats is refused. The converter runs with Hugging Face offline
  (`HF_HUB_OFFLINE`), so the code a repository names can't be fetched either. A folder of your own is read as it is.
- **Gated models:** set `HF_TOKEN` to a token of yours after accepting the model's terms on its page. `HF_ENDPOINT`
  (a mirror) is used as for downloads.
- **The converter** is `convert_hf_to_gguf.py` from the source of the llama.cpp build the app bundles, pinned in
  `desktop/llama-convert.json` with the archive's SHA-256. It is downloaded once (about 40 MB) and checked before
  anything in it is used, and only the converter's own files are unpacked, into the data folder (`<data>/convert/`).
- **It runs with `uv`** (`uv run --with-requirements` on the release's requirements file, in a Python 3.12 `uv`
  manages): the first import installs the converter's packages, PyTorch among them (about 1 GB, kept in `uv`'s cache).
  `uv` isn't installed by NeuralGTR; when it is missing the import says where to get it.
- **`llama-quantize`** is the bundled one beside llama-server ([The bundled llama-server](#the-bundled-llama-server)),
  else one on `PATH` (llama.cpp's own builds, `brew install llama.cpp`). F16 needs none.
- **Progress** is shown per step: getting the converter, downloading, converting, quantizing. **Stop** in the app or
  Ctrl+C in the terminal stops it.
  Everything is made in a folder of its own, deleted at the end whether it finished, failed or was stopped; only the
  finished `.gguf` moves to `--out` (by default `<data>/models`, beside the models `ngtr models pull` gets), under the
  model's name and size, never replacing a file, and is added to the local models `ngtr models serve` runs (`--data`
  and `NEURALGTR_DATA` as for the other `ngtr models` commands). The app's own import puts it in the app's models
  folder.
- **Checked** (2026-12-18): `HuggingFaceTB/SmolLM2-135M-Instruct` imported on a Mac at Q4_K_M with the pinned
  converter and the bundled llama-quantize, and the result answered through the bundled llama-server. The size shown
  first is an estimate: small models come out larger, since their embeddings stay at higher precision. The steps, refusals and clean-up are tested with stand-ins for both
  (`desktop/src/local-convert.test.ts`).

## The MLX engine

On Apple silicon with macOS 14 or newer, models in MLX's format run too, on MLX's own server (`mlx_lm.server`;
`desktop/src/local-mlx.ts`, rules in `local-mlx-rules.ts`). **Find a model** has a switch between GGUF and MLX, and an MLX
model loads, unloads and answers like any other.

- **Installed on request, about 450 MB.** The first MLX model you get installs it, into `<userData>/mlx`: a Python of its
  own and the packages pinned in `desktop/mlx-engine.json`, each checked against its SHA-256, none built from source.
  **Remove** takes it away again and leaves the models.
- **Updated with the app.** A new app version can pin a newer engine; the page then offers the update.
  `desktop/scripts/pin-mlx.mjs` writes the pins, in the weekly update check (AGENTS.md).
- **What it may do.** The server runs offline (it can't look a model up on the network), on loopback behind the gateway.
  It has no key of its own, unlike llama-server, so another program on the computer that finds its port could use it; web
  pages can't read its answers (`--allowed-origins`).
  Python files in a model's repository are never downloaded, and the server is never told to trust one.
- **Conversations remembered on disk** (below), if you turn it on.
- **Which to pick.** GGUF stays the recommendation: with **Faster replies** it is as fast at prose and much faster at
  edits (table above), and the same on every system. MLX is there for models that come only in its format, and for
  anyone who finds theirs faster with it. It has no speculative decoding here.
- **Only on Macs.** MLX is Apple's framework for its own chips; there is no such engine for Windows or Linux to offer, so
  this is the one part of local models that differs by system.

### Conversations remembered on disk

An engine keeps what it has read in memory, and loses it when the model unloads, so a long chat or project is read again
from the start. **Remember conversations on disk (MLX)** under **Your models** (shown once you have an MLX model; off by
default) keeps it in files: 5, 10 or 20 GB at most, the entries used longest ago dropped first.

- **What is in the files:** what the model read, your messages and memories included, readable only by your account on
  the computer. They aren't encrypted, and deleting a chat doesn't delete them: **Clear** or turning it off does, and an
  entry nothing has used for a week goes when the app starts.
- **Never kept:** private chats and the app's own short questions (titles, summaries). Another app's request is left out
  when it says `"store": false`.
- **How it works:** `desktop/src/mlx-cache.py` is MLX's own server with its prompt cache extended: an entry is written when
  the server drops it for room or stops, and read back when a prompt starts the same way with at least 256 more tokens
  than memory has. The files are in `<userData>/mlx-conversations`. A damaged file is deleted and the prompt read again.
- llama-server has nothing like it here: its prompts stay in memory only.

### Instructions kept on disk

Most of what a chat sends before the user's words is the app's own text, the same in every chat. Reading it takes a 9B
model on an M4 about 23 seconds, taking it back from a file 0.3 (2027-01-02, Qwen3.5 9B with its image encoder: 30 seconds
from starting the model to ready the first time, under 6 from then on). So llama-server saves what it read
(`desktop/src/local-kept.ts`).

- **What is in the file:** the app's instructions and the tools a chat offers, those of the user's MCP servers included.
  Never the user's own instructions, memories, projects, skills, place, date or messages: `use-chat.ts` puts them after the app's text
  (`fixed`), and they are read each time the model loads.
- **How it works:** reading ahead asks for the app's text alone first, marked `keep_read`. The gateway takes the mark out,
  has the engine read in its first slot, and asks it to save that slot (`--slot-save-path`) before any other request goes to
  the engine, so nothing else can be in the file. The mark counts for nothing from the local API or for a custom model, whose own instructions would be in
  it.
- **When it is read again:** when the app's text, the tools, the model's file, the engine or how it runs changed. Each is part of
  the file's name. A file the engine can't take back is deleted and the text read.
- **Where:** `<userData>/model-instructions`, readable only by the user's account: one for each model, 100 to 300 MB for most. One that wasn't
  used for a month goes when the app starts.
- **A chat's tools stay the same** in every round (`webTools`), as they come first in what a model reads: a tool less after
  the first call had it read everything again.
- MLX has no such file: see above for what it can keep.

## The bundled llama-server

Every package carries llama.cpp's `llama-server` and the libraries it loads in `resources/llama` (`llamaServer()` in
`desktop/src/local-models.ts`), so local models run with nothing else installed. It is llama.cpp's own release build
(MIT, its `LICENSE` beside it), pinned in `desktop/llama-server.json`: a stable release (`release`), its build tag, and
for each system and processor one archive with its SHA-256. `desktop/scripts/fetch-llama.mjs` (`npm run llama`, and
`app/packaging/stage.mjs` for every package) downloads each archive from llama.cpp's GitHub release, refuses one whose SHA-256 differs, keeps
only `llama-server`, `llama-quantize` ([Importing Safetensors weights](#importing-safetensors-weights)), their libraries
and the licenses, and on this computer's processor starts both so a missing library shows at build time. `stage.mjs` copies the folder into each package; a package without it is not
made.

| System | Build | GPU |
| --- | --- | --- |
| macOS arm64, x64 | `macos-arm64`, `macos-x64` | Metal on Apple silicon; CPU on Intel |
| Windows x64, arm64 | `win-vulkan-x64`, `win-vulkan-arm64` | Vulkan (NVIDIA, AMD, Intel, Qualcomm drivers); CPU when there is none |
| Linux x64, arm64 (every package) | `ubuntu-vulkan-x64`, `ubuntu-vulkan-arm64` | Vulkan; CPU when there is no Vulkan driver |

Vulkan rather than CUDA or ROCm: one build reaches every vendor's GPU in about 40 MB, where CUDA's is about 400 MB and
needs NVIDIA's runtime. Those come as an optional download
([Faster GPU engines](#faster-gpu-engines)). The Vulkan and CPU code are separate libraries that llama.cpp loads only when the computer has
them, so the same build runs without a GPU. The Intel Mac build has no Metal library. Signing covers these files like
the rest of the app ([Builds](desktop.md#builds)).

**Updates:** the version moves with the app. The weekly update check (AGENTS.md) bumps `llama-server.json` to the
newest stable release (its build tag is the release's `nightly-tag.txt`) with the new archives' SHA-256, as GitHub
lists them. A build from source without `npm run llama` falls back to the user's own llama-server (Homebrew's, or one in
`/usr/local/bin`, `/usr/bin` or on `PATH`), and the page says how to get one when there is none.

## Faster GPU engines

Status (2026-12-18): **built**, tested with stand-in engines; not yet run on a real NVIDIA or AMD GPU
([#96](https://github.com/NeuralGTR/NeuralGTR/issues/96)).

The bundled llama-server runs on every GPU through Vulkan ([The bundled llama-server](#the-bundled-llama-server)). On
NVIDIA and AMD GPUs, llama.cpp's CUDA and ROCm builds are usually faster, but each is hundreds of MB and needs the
vendor's driver, so they are an optional download: **Settings → Models → On this computer** offers one under **This
computer** when this computer has a GPU it would help, and `ngtr models engine` does the same on a server
(`desktop/src/local-engines.ts`, rules in `local-engines-rules.ts`).

| Engine | For | Builds (llama.cpp's own release, pinned) | Download |
| --- | --- | --- | --- |
| `cuda-13` | NVIDIA, driver 580 or newer, compute capability 7.5 or newer (Turing and later) | Linux x64, arm64; Windows x64, arm64 | about 680 MB with the CUDA runtime |
| `cuda-12` | NVIDIA with an older driver (525.60 on Linux, 528.33 on Windows) or an older GPU (compute capability 5.0 to 7.0) | Linux x64; Windows x64 | about 770 to 830 MB with the CUDA runtime |
| `rocm` | AMD | Linux x64 (needs ROCm installed: llama.cpp's Linux build doesn't carry its libraries); Windows x64 | about 310 MB |

- **Pinned like the bundled build.** `engines` in `desktop/llama-server.json` names each engine's archives for each
  system and processor with their SHA-256 and size, from the same llama.cpp build as the bundled one. An archive whose
  SHA-256 differs is refused. Nothing is downloaded that isn't pinned there; macOS has none (Metal is bundled), and a
  system or processor with no official build (Linux arm64 ROCm, Windows arm64 ROCm, Linux arm64 CUDA 12) is not offered.
- **Which one is offered** (`pickEngine`): NVIDIA's driver version and compute capability come from `nvidia-smi`; an AMD
  GPU from Linux's `/sys/class/drm` (and ROCm from `/opt/rocm` or `rocminfo`) or Windows's display adapters. A driver
  too old for either CUDA build says so instead of offering one.
- **Checked before it is used.** After the download, the engine runs `llama-server --list-devices`; unless it lists a
  CUDA or ROCm device, it is removed again and the page says the engine couldn't use the GPU (most often a missing or
  old driver, or ROCm not installed on Linux). Engines live in `<userData>/engines/<name>/` (`<data>/engines` for the
  server, or `NEURALGTR_ENGINES`).
- **Falls back on its own.** If the engine stops while a model is loading (a driver problem, a library missing), the
  app goes back to the bundled engine for that request and every one after, and **This computer** says so with the
  engine's last lines; **Use** tries it again.
- **The speed check shows the difference.** A check records which engine ran it, and a model shows the last result on
  each engine it was checked with ([Speed check](#speed-check)).
- **Updates.** The weekly update check bumps the engines' pins with the bundled build. An engine from an older build
  isn't used (the bundled one runs) until **Update** downloads the new one.
- **On a server:** `ngtr models engine` lists what this computer would get, `ngtr models engine install [name]` gets
  the one offered (or the one named), `ngtr models engine use <name|bundled>` and `ngtr models engine remove <name>`.
  The Docker image takes `--build-arg ENGINE=cuda-13` (or `cuda-12`) to carry an engine, downloaded and checked
  against its pins while the image is built; run it with `--gpus all` (NVIDIA Container Toolkit). ROCm isn't offered in
  the image: llama.cpp's Linux ROCm build needs ROCm's own libraries, which would make it several GB; on an AMD server,
  install ROCm and run `ngtr models engine install rocm` directly. CI builds only the default image (the CUDA one is
  about 1.5 GB).
