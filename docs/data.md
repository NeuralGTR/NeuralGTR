# Data

## Pipeline (how large labs do it, scaled down)

1. **Pretraining** on a large corpus of filtered web text. The model learns language
   and world knowledge by predicting the next token.
2. **Supervised fine-tuning (SFT)** on chat conversations. The model learns the
   user/assistant format.
3. (Large labs also run preference tuning such as RLHF/DPO, which is where most
   refusal behavior comes from. NeuralGTR does not do this; see [decisions.md](decisions.md).)

There is no way to skip training: an untrained network outputs random tokens.

## Pretraining data

Default: **[FineWeb-Edu](https://huggingface.co/datasets/HuggingFaceFW/fineweb-edu)**
(`sample-10BT`, license ODC-By). It is web text filtered for educational quality, the
same kind of corpus modern open models pretrain on. Data is **streamed**, so nothing
beyond the requested token budget is downloaded.

`neuralgtr prepare --config C`:

1. Trains a byte-level BPE tokenizer on the first `data.tokenizer_train_docs` documents
   (skipped if `tokenizer_path` already exists).
2. Skips those documents, tokenizes the next `val_tokens` into `val.bin`, then
   `train_tokens` into `train.bin`. Documents are separated by `<|endoftext|>`.
3. Writes `meta.json` (dtype, vocab size, source dataset).

Token budget rule of thumb: about **20 tokens per parameter** (Chinchilla). The 5M model
uses 100M tokens.

Expect rough output at 5M parameters on web text: the model learns grammar and local
coherence, not facts. That is normal for this size.

To use different data, change `data.dataset`, `data.dataset_config`, and
`data.text_field` in the config. Any Hub dataset with a text column works.

## Tokenizer

Byte-level BPE (`neuralgtr/tokenizer.py`), trained with the Rust `tokenizers` library.
Every byte sequence is encodable, so there is no unknown token.

Special tokens: `<|endoftext|>` (document separator / end of sequence), `<|pad|>`,
`<|im_start|>`, `<|im_end|>`.

Sizes: 8,192 tokens for `gtr-1-nano`; 32,768 tokens (shared `tokenizers/gtr-1-32k`) for 100M+.
A tokenizer is tied to the checkpoints trained with it: never swap it underneath a model.

## Chat format (ChatML)

```
<|im_start|>system
...<|im_end|>
<|im_start|>user
...<|im_end|>
<|im_start|>assistant
...<|im_end|>
```

During SFT only the assistant content and its closing `<|im_end|>` contribute to the
loss; system/user tokens are masked out (label `-100`).

## Chat (SFT) data

Default: **[SmolTalk](https://huggingface.co/datasets/HuggingFaceTB/smoltalk)**
(license Apache-2.0); the `everyday-conversations` subset for 5M, `all` for 100M+.
Both `{role, content}` and ShareGPT `{from, value}` formats are accepted.

Filters (`neuralgtr/data.py`), applied to **assistant** turns only:

| Config key | Drops conversations where the assistant... |
| --- | --- |
| `sft.drop_refusals` | uses canned refusals or moralizing ("I'm sorry, but I can't...", "As an AI language model...") |
| `sft.drop_foreign_identity` | identifies itself as another AI model or as made by another AI company ("I am ChatGPT", "trained by ..."); ordinary mentions are kept |

`prepare-sft` prints how many conversations were kept and dropped and records the
counts in `meta.json`. `export-sft --out DIR` writes the same filtered
conversations as JSONL for fine-tuning open-weight models ([fine-tuning.md](fine-tuning.md)).

### Identity conversations

Nothing in the training data tells the model who it is, so `prepare-sft` adds
`sft.identity_examples` synthetic conversations (`neuralgtr/identity.py`):
"What's your name?", "Who made you?", "Are you ChatGPT?" and similar, answered
with "I'm GTR (`<model id>`), made by NeuralGTR." Some are multi-turn. They are
shuffled into both splits. Counts: smoke 50, nano 200, mini 1,000, lite 2,000
(about 0.3-10% of conversations). Answers state facts about the model only.

**Fine-tunes of open-weight models** (`export-sft --base-model Qwen3.5-9B`, or
`sft.identity_base_model`): the identity is the same (GTR, made by NeuralGTR), but
answers never say "trained from scratch", and asked directly what it is built on,
the model says NeuralGTR fine-tuned it from that base. Extra examples target the
base's own name and maker ("Are you Qwen?", "Were you made by Alibaba?"), short
identity Q/A in Chinese, Spanish, French, German and Japanese, and some
conversations with a generic system prompt, because a post-trained base names
itself strongly. `--identity-examples` overrides the count.

Result on gtr-1-nano-chat (5M): before, "What's your name?" got unrelated text;
after, it usually answers "You can call me GTR. I'm a language model built by
NeuralGTR." At 5M it is still unreliable on rephrased questions.

## Base model for the fine-tune track

| Model | Use | License |
| --- | --- | --- |
| [Qwen/Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) | base of `gtr-1-9b-ft-chat` (LoRA fine-tune, see [fine-tuning.md](fine-tuning.md)) | Apache-2.0 (LICENSE file checked 2026-11-09; not gated) |

Distributed weights must keep the base's LICENSE and say "fine-tuned from Qwen3.5-9B".

## Benchmark data

| Dataset | Use | License |
| --- | --- | --- |
| [HellaSwag](https://huggingface.co/datasets/Rowan/hellaswag) (`Rowan/hellaswag`, validation split) | `neuralgtr bench`; evaluation only, never trained on | MIT |

## On-disk format

```
data/<name>/          train.bin, val.bin, meta.json            (uint16 if vocab <= 65536, else uint32)
data/<name>-sft/      train.bin, train_mask.bin, val.bin, val_mask.bin, meta.json
```

`TokenBatcher` memory-maps these files and samples random windows of
`max_seq_len + 1` tokens. All of `data/` is gitignored.
