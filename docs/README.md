# NeuralGTR documentation

| Doc | Contents |
| --- | --- |
| [architecture.md](architecture.md) | the transformer, layer by layer, and why each piece is there |
| [data.md](data.md) | pretraining and chat datasets, tokenizer, SFT filters, on-disk format |
| [training.md](training.md) | the training loop, schedules, checkpoints, resuming, logs |
| [scaling.md](scaling.md) | going from 5M to 100M to 500M+, multi-GPU, compute estimates |
| [api.md](api.md) | CLI generation/chat and the OpenAI-compatible HTTP server |
| [web.md](web.md) | the browser chat UI (Next.js + TypeScript) and how it talks to the API |
| [decisions.md](decisions.md) | why things are the way they are; version pins |
| [roadmap.md](roadmap.md) | what comes next |

Keep these in sync with the code: every change that alters behavior updates the relevant doc.
