# Roadmap

## Now: gtr-1-nano
- [x] Architecture, tokenizer, data pipeline, training loop, SFT, CLI, API, tests
- [x] Smoke run end to end on the M4 (prepare -> train -> SFT -> chat/API)
- [ ] CSAM filtering in pretraining/SFT data and a serving-time block (required; see AGENTS.md)
- [ ] Unbuffered training logs so `*-run.log` updates live
- [ ] MPS throughput: profile attention/LM-head on MPS (currently ~24K tok/s)
- [ ] Full 5M pretraining run on the M4; record loss curve and tokens/sec in `decisions.md`
- [ ] SFT run; spot-check chat quality

## Next: gtr-1-small
- [ ] Train the shared 32k tokenizer (`tokenizers/gtr-1-32k`)
- [ ] Rent a single GPU; validate `compile: true` and bf16
- [ ] Add a small benchmark eval (e.g. HellaSwag-style multiple choice) next to perplexity
- [ ] Bias and refusal evals: measure, don't hand-edit

## Later: gtr-1-base and beyond
- [ ] Multi-GPU DDP run; FSDP if memory requires it
- [ ] Longer context (RoPE scaling), larger data mix (code, math, multilingual)
- [ ] Safetensors export and quantized inference (int8/int4) for local use
- [ ] Batched / concurrent inference in the server
