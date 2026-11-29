# Architecture

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

NeuralGTR is a **decoder-only transformer** (`neuralgtr/modeling/transformer.py`), the design used by
Llama 2/3, Mistral, and Qwen 2. Only `ModelConfig` changes between sizes.

```
tokens -> token embedding -> [ Block x n_layers ] -> RMSNorm -> LM head (tied) -> logits

Block:
  x = x + Attention(RMSNorm(x))      # GQA + RoPE, causal
  x = x + SwiGLU(RMSNorm(x))
```

| Component | Choice | Why |
| --- | --- | --- |
| Normalization | **RMSNorm**, pre-norm | cheaper than LayerNorm, stable at depth; computed in fp32 |
| Positions | **RoPE** (rotate-half form) | relative positions, no learned table, extendable via `rope_theta` |
| Attention | **Grouped-query attention** | `n_kv_heads < n_heads` shrinks the KV cache (2-5x) with little quality loss |
| Kernel | `F.scaled_dot_product_attention` | uses FlashAttention / memory-efficient kernels where available (CUDA, MPS) |
| Feed-forward | **SwiGLU** | `w_down(silu(w_gate x) * w_up x)`; better than GELU MLP at equal params |
| Biases | none | standard in modern LLMs |
| Embeddings | **tied** with the LM head | big saving at small scale (2.1M of the 5M model) |
| Init | N(0, 0.02); residual projections scaled by 1/sqrt(2 * n_layers) | keeps the residual stream variance stable with depth |

## KV cache

`KVCache` pre-allocates `[B, n_kv_heads, max_seq_len, head_dim]` buffers per layer.
Generation does one prefill pass over the prompt, then one token per step. The
attention path handles three cases: fresh causal sequence, single-token decode, and
chunked prefill on top of an existing cache (causal mask with an offset). The test
`test_kv_cache_matches_full_forward` checks cached decoding equals a full forward pass.

## Parameter budget (gtr-1-nano)

| Part | Params |
| --- | --- |
| Token embedding (tied, 8192 x 256) | 2.10M |
| Per layer: attention (q 256x256, k/v 256x128, o 256x256) | 0.20M |
| Per layer: SwiGLU (3 x 256 x 704) | 0.54M |
| 4 layers total | 2.95M |
| **Total** | **5.05M** |

At this size the embedding is ~40% of the model; at 500M it is ~8%. That is why
`gtr-1-mini`/`gtr-1-lite` move to a 32k vocabulary.

## Not (yet) included

Mixture-of-experts, sliding-window attention, multi-token prediction, and long-context
RoPE scaling are deliberately out of scope until the dense model is validated. See
[roadmap.md](../project/roadmap.md).
