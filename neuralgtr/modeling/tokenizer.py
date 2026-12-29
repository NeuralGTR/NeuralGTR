"""Byte-level BPE tokenizer and chat template.

We train our own tokenizer (GPT-2 / Llama-3 style byte-level BPE) with the
Rust ``tokenizers`` library so every byte sequence is encodable and nothing
maps to an "unknown" token.

Chat formatting uses ChatML-style special tokens::

    <|im_start|>system\n...<|im_end|>\n
    <|im_start|>user\n...<|im_end|>\n
    <|im_start|>assistant\n...<|im_end|>\n
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from pathlib import Path

from tokenizers import Tokenizer as HFTokenizer
from tokenizers import decoders, models, pre_tokenizers, trainers

EOT = "<|endoftext|>"
PAD = "<|pad|>"
IM_START = "<|im_start|>"
IM_END = "<|im_end|>"
SPECIAL_TOKENS = [EOT, PAD, IM_START, IM_END]


def train_tokenizer(texts: Iterable[str], vocab_size: int, out_path: str | Path) -> Tokenizer:
    tok = HFTokenizer(models.BPE())
    tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(
        vocab_size=vocab_size,
        special_tokens=SPECIAL_TOKENS,
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
        show_progress=True,
    )
    tok.train_from_iterator(texts, trainer=trainer)
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tok.save(str(out_path))
    return Tokenizer(out_path)


class Tokenizer:
    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        self._tok = HFTokenizer.from_file(str(self.path))
        self.eot_id = self._require(EOT)
        self.pad_id = self._require(PAD)
        self.im_start_id = self._require(IM_START)
        self.im_end_id = self._require(IM_END)

    def _require(self, token: str) -> int:
        tid = self._tok.token_to_id(token)
        if tid is None:
            raise ValueError(f"tokenizer at {self.path} is missing special token {token}")
        return tid

    @property
    def vocab_size(self) -> int:
        return self._tok.get_vocab_size()

    def encode(self, text: str) -> list[int]:
        return self._tok.encode(text, add_special_tokens=False).ids

    def encode_batch(self, texts: list[str]) -> list[list[int]]:
        return [e.ids for e in self._tok.encode_batch(texts, add_special_tokens=False)]

    def decode(self, ids: list[int], skip_special: bool = True) -> str:
        return self._tok.decode(ids, skip_special_tokens=skip_special)

    # ---- chat template -------------------------------------------------

    def encode_chat(
        self,
        messages: list[dict[str, str]],
        add_generation_prompt: bool = False,
        train_on: str = "assistant",
        continue_final_message: bool = False,
    ) -> tuple[list[int], list[bool]]:
        """Encode a conversation.

        Returns (ids, loss_mask). ``loss_mask[i]`` is True when token ``i``
        should be predicted during SFT (assistant content and its closing
        ``<|im_end|>``). With ``add_generation_prompt`` the sequence ends with
        an open assistant turn ready for generation. With
        ``continue_final_message`` the last message (an assistant reply) is left
        open, without ``<|im_end|>``, so generation continues it.
        """
        ids: list[int] = []
        mask: list[bool] = []
        for i, m in enumerate(messages):
            role, content = m["role"], m["content"]
            header = [self.im_start_id] + self.encode(f"{role}\n")
            if continue_final_message and i == len(messages) - 1:
                ids += header + self.encode(content)
                mask += [False] * (len(ids) - len(mask))
                return ids, mask
            body = self.encode(content) + [self.im_end_id]
            newline = self.encode("\n")
            trainable = role == train_on
            ids += header + body + newline
            mask += [False] * len(header) + [trainable] * len(body) + [False] * len(newline)
        if add_generation_prompt:
            header = [self.im_start_id] + self.encode("assistant\n")
            ids += header
            mask += [False] * len(header)
        return ids, mask


def iter_texts(rows: Iterable[dict], field: str) -> Iterator[str]:
    for r in rows:
        t = r.get(field)
        if t:
            yield t
