---
title: Choosing a model
description: How the model picker works: local models, your own providers and hosted open models, what each row tells you, and which to pick.
section: start
order: 10
reviewed: 2026-12-10
sources: docs/product/web.md#model-picker, docs/product/web.md#model-presets, docs/product/web.md#try-with-another-model, docs/product/web.md#hosted-open-models
---

Every chat in NeuralGTR runs on a model you choose. The picker shows them all in one place and says where each chat goes.

## Open the picker

Click the model button under the message box. On a phone, tap the title at the top of the chat. Type in the picker's box to filter the list.

## The three groups

- **On this computer** (desktop app): models running on your own computer. Private and offline: nothing leaves the computer. Below them you can start a downloaded model or get one recommended for your computer. See [Local models](/local-models).
- **Your own models**: the models of providers you connected with your own key, one group per connection. Chats with these go straight to that company, under its terms. See [Bring your own provider](/providers).
- **Hosted open models**: open models made by others that NeuralGTR runs on its own servers. See [Hosted models](/hosted-models).

## Presets

A preset is a model saved with a name, its own instructions, options and knowledge bases, like a "Writing coach" that always answers with your style guide in mind. Make one in **Settings → Models → Presets**. Presets are listed first in the picker, under **Your presets**, and the model button shows the preset's name while it's picked. Picking a plain model leaves the preset.

## Try another model on one reply

Under the last reply, next to **Regenerate**, click **Try with another model** and pick one. It answers the same question, and the ‹ 1/2 › arrows flip between the two replies, each with the name of the model that wrote it. The model you pick gets the chat, so check where it runs in the list. Your chat stays on the model it had. Shared chats don't have this button.

## Reading a row

Each model shows:

1. Its name and maker, with a **Best for** pill when it ranks highest for chat, coding or images.
2. One line on what it's good at.
3. A short facts line: **Images** if it can read images, **Video** if it can watch videos, **Fast** for models that write quickly, and the size of its context window.

## Which one should I pick?

| If you want | Pick |
| --- | --- |
| Chats that never leave your computer | a model **On this computer** |
| The newest frontier models | **Your own models** with a provider key |
| Something free that just works | the default hosted model |
| Code | a model marked **Best for coding** |

A model you pick stays picked for your next chats. NeuralGTR never switches you to another company's model on its own: a chat only goes to an outside provider after you pick one of its models.
