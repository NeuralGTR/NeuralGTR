"""MLX's own server (mlx_lm.server) with the prompts it has read kept on disk between runs.

The app starts this instead of `mlx_lm.server` when "Remember conversations on disk" is on
(docs/product/local-models.md#conversations-remembered-on-disk). The server already keeps what it read in memory
and loses it when the model unloads; here that memory is written down when an entry is dropped or the server stops, and
read back when a prompt starts the same way. Everything else is the server's own.

NEURALGTR_CACHE_DIR: the folder, shared by every model. NEURALGTR_CACHE_BYTES: the most it may hold.
NEURALGTR_CACHE_MODEL: what tells this model's entries from the others'. A request with OpenAI's
`store: false` (a private chat) is never written.
"""

import hashlib
import json
import os
import signal
from pathlib import Path

import mlx.core as mx
from mlx_lm import server
from mlx_lm.models.cache import LRUPromptCache, can_trim_prompt_cache, load_prompt_cache, save_prompt_cache

ROOT = Path(os.environ["NEURALGTR_CACHE_DIR"])
MODEL = os.environ["NEURALGTR_CACHE_MODEL"]
LIMIT = int(os.environ["NEURALGTR_CACHE_BYTES"])
# Shorter prompts are read again faster than they are worth keeping.
MIN_TOKENS = 256


def common(a, b):
    """How many tokens two prompts share from the start."""
    n = min(len(a), len(b))
    if a[:n] == b[:n]:
        return n
    return next(i for i in range(n) if a[i] != b[i])


class DiskPromptCache(LRUPromptCache):
    """The server's prompt cache, with what it forgets written to disk. Used only on the generation thread."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.private = []
        self.disk = {}
        ROOT.mkdir(parents=True, exist_ok=True)
        for about in ROOT.glob("*.json"):
            try:
                entry = json.loads(about.read_text())
                if not self.file(about.stem).exists():
                    self.forget(about.stem)
                elif entry["model"] == MODEL:
                    self.disk[about.stem] = entry
            except (OSError, ValueError, KeyError):
                self.forget(about.stem)
        drop = self._trie.pop

        def pop(model, tokens):
            entry = drop(model, tokens)
            self.save(tokens, entry.prompt_cache)
            return entry

        # Every entry the cache drops for room leaves through here.
        self._trie.pop = pop

    def file(self, name):
        return ROOT / f"{name}.safetensors"

    def forget(self, name):
        self.disk.pop(name, None)
        for f in (self.file(name), ROOT / f"{name}.json"):
            f.unlink(missing_ok=True)

    def is_private(self, tokens):
        """Whether an entry comes from a private request: one of them starts with all of the other."""
        return any(common(tokens, p) == min(len(tokens), len(p)) for p in self.private)

    def save(self, tokens, cache):
        """Writes one entry. A failure (a full disk) only means the prompt is read again next time."""
        tokens = list(tokens)
        if len(tokens) < MIN_TOKENS or not all(isinstance(t, int) for t in tokens) or self.is_private(tokens):
            return
        size = sum(c.nbytes for c in cache)
        if size > LIMIT:
            return
        name = hashlib.sha256(json.dumps([MODEL, tokens]).encode()).hexdigest()[:32]
        try:
            if name in self.disk:
                os.utime(self.file(name))
                return
            trim = can_trim_prompt_cache(cache)
            # A longer conversation that can be cut back stands in for its own beginnings.
            for old, e in list(self.disk.items()):
                if (
                    e["trim"]
                    and trim
                    and len(e["tokens"]) < len(tokens)
                    and common(e["tokens"], tokens) == len(e["tokens"])
                ):
                    self.forget(old)
            self.make_room(size)
            part = ROOT / f"{name}.part.safetensors"
            save_prompt_cache(str(part), cache)
            part.rename(self.file(name))
            about = {"model": MODEL, "tokens": tokens, "trim": trim}
            (ROOT / f"{name}.json").write_text(json.dumps(about))
            self.disk[name] = about
        except Exception as e:
            print(f"cache not saved: {e}", flush=True)
            (ROOT / f"{name}.part.safetensors").unlink(missing_ok=True)
            self.forget(name)

    def make_room(self, size):
        """Drops the entries used longest ago until `size` more bytes fit."""
        files = sorted(((f.stat(), f.stem) for f in ROOT.glob("*.safetensors")), key=lambda f: f[0].st_mtime)
        total = sum(s.st_size for s, _ in files)
        for s, name in files:
            if total + size <= LIMIT:
                return
            self.forget(name)
            total -= s.st_size

    def fetch_nearest_cache(self, model, tokens):
        cache, rest = super().fetch_nearest_cache(model, tokens)
        have = len(tokens) - len(rest)
        best, name = max(((self.usable(e, tokens), n) for n, e in self.disk.items()), default=(0, None))
        if best - have < MIN_TOKENS:
            return cache, rest
        try:
            saved = load_prompt_cache(str(self.file(name)))
            # Read now: the file may be dropped while its arrays are still to be loaded.
            mx.eval([c.state for c in saved])
            os.utime(self.file(name))
        except Exception as e:
            print(f"saved cache not read: {e}", flush=True)
            self.forget(name)
            return cache, rest
        self.insert_cache(model, self.disk[name]["tokens"], saved)
        print(f"read {best} tokens from disk", flush=True)
        return super().fetch_nearest_cache(model, tokens)

    @staticmethod
    def usable(entry, tokens):
        n = common(entry["tokens"], tokens)
        return n if entry["trim"] or n == len(entry["tokens"]) else 0

    def flush(self):
        """Writes what is still in memory, the latest last so that it stays when room runs out."""
        for lru in self._lru._lrus.values():
            for model, tokens in list(lru):
                self.save(tokens, self._trie.get(model, tokens).prompt_cache)


def main():
    os.umask(0o077)
    caches = []

    def make(*args, **kwargs):
        caches.append(DiskPromptCache(*args, **kwargs))
        return caches[-1]

    server.LRUPromptCache = make

    generate = server.ResponseGenerator._run_generate
    tokenize = server.ResponseGenerator._tokenize

    def run_generate(self):
        try:
            generate(self)
        finally:
            for c in caches:
                c.flush()

    def tokenize_marked(self, tokenizer, request, args):
        out = tokenize(self, tokenizer, request, args)
        if getattr(request, "private", False):
            for c in caches:
                c.private.append(list(out[0]))
        return out

    server.ResponseGenerator._run_generate = run_generate
    server.ResponseGenerator._tokenize = tokenize_marked

    for name in ("handle_chat_completions", "handle_text_completions"):
        handle = getattr(server.APIHandler, name)

        def marked(self, handle=handle):
            request = handle(self)
            request.private = self.body.get("store") is False
            return request

        setattr(server.APIHandler, name, marked)

    def stop(*_):
        # The server's own clean stop. A second signal while it writes changes nothing.
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    server.main()


if __name__ == "__main__":
    main()
