"use client";

import { useEffect, useRef, useState } from "react";

import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { RECOMMENDED_MODELS, watchLocalModels, type LocalStatus } from "@/lib/models/local-models";
import { DownloadIcon, FolderIcon, TrashIcon } from "@/components/ui/icons";

const gb = (n: number) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;

/**
 * Settings → Models → On this computer, in NeuralGTR Desktop only (docs/product/desktop.md#local-models):
 * add a GGUF file or download one from Hugging Face, then start it. A running model joins the model picker.
 */
export function LocalModelsSettings({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState<LocalStatus | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    name: string;
    done: number;
    total: number;
  } | null>(null);

  // The parent's callback may change every render; subscribe once and call the latest one.
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  }, [onChanged]);
  useEffect(
    () =>
      watchLocalModels((s) => {
        setStatus(s);
        changed.current();
      }),
    [],
  );
  useEffect(() => onDesktopEvent("local-models:progress", (p) => setProgress(p as typeof progress)), []);

  const act = async (key: string, channel: string, arg?: unknown) => {
    setBusy(key);
    setError(null);
    try {
      setStatus(await desktopCall<LocalStatus>(channel, arg));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const downloading = !!status?.downloading.length;
  const platform = desktopBridge()?.platform;
  return (
    <div className="flex flex-col gap-4 border-b border-border py-5">
      <div>
        <p className="text-[15px] font-medium">On this computer</p>
        <p className="mt-1 text-sm leading-5 text-muted">
          Run an open model (a GGUF file) with llama.cpp on this computer. Chats with it don&apos;t leave your machine.
        </p>
      </div>
      {status && !status.server && (
        <p className="rounded-2xl bg-surface px-4 py-3 text-sm leading-5 text-muted">
          Running models here needs llama.cpp, which this version of the app doesn&apos;t include yet.{" "}
          {platform === "darwin" ? (
            <>
              Install it with <code className="font-mono text-[13px] text-foreground">brew install llama.cpp</code>, then come back here.
            </>
          ) : platform === "linux" ? (
            <>
              Install llama.cpp so <code className="font-mono text-[13px] text-foreground">llama-server</code> is in /usr/local/bin or /usr/bin, then
              come back here.
            </>
          ) : (
            <>It can&apos;t be added on Windows yet.</>
          )}
        </p>
      )}
      {!!status?.models.length && (
        <ul className="flex flex-col gap-2">
          {status.models.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-border px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={m.path}>
                  {m.name}
                </p>
                <p className="text-xs text-muted">
                  {gb(m.size)}
                  {m.running ? (m.running.ready ? " · running" : " · starting…") : ""}
                </p>
              </div>
              <button
                type="button"
                disabled={!!busy || !status.server}
                onClick={() => void act(m.id, m.running ? "local-models:stop" : "local-models:start", { id: m.id })}
                className="min-h-9 rounded-full border border-border px-4 text-sm hover:bg-hover disabled:opacity-40"
              >
                {busy === m.id ? "…" : m.running ? "Stop" : "Start"}
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  window.confirm(
                    m.managed ? `Delete ${m.name}? The downloaded file is removed.` : `Remove ${m.name} from the list? The file stays where it is.`,
                  ) && void act(m.id, "local-models:remove", { id: m.id })
                }
                aria-label={`Remove ${m.name}`}
                className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
              >
                <TrashIcon size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* One click: download a recommended model, then start it. */}
      {status?.server && (
        <ul className="flex flex-col gap-2">
          {RECOMMENDED_MODELS.filter((r) => !status.models.some((m) => m.name === r.file)).map((r) => (
            <li key={r.url} className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{r.name}</p>
                <p className="text-xs text-muted">
                  {r.note} · {gb(r.size)}
                </p>
              </div>
              <button
                type="button"
                disabled={!!busy || downloading}
                onClick={() =>
                  void act(r.url, "local-models:download", { url: r.url }).then(async () => {
                    const got = (await desktopCall<LocalStatus>("local-models:status")).models.find((m) => m.name === r.file);
                    if (got) await act(got.id, "local-models:start", { id: got.id });
                  })
                }
                className="flex min-h-9 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-40"
              >
                <DownloadIcon size={14} /> {busy === r.url ? "Downloading…" : "Get"}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void act("file", "local-models:add-file")}
          className="flex min-h-11 items-center justify-center gap-2 self-start rounded-full border border-border px-4 text-sm hover:bg-hover disabled:opacity-40"
        >
          <FolderIcon size={15} /> Add a GGUF file…
        </button>
        <form
          className="flex gap-2 max-sm:flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim())
              void act("download", "local-models:download", {
                url: url.trim(),
              }).then(() => setUrl(""));
          }}
        >
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://huggingface.co/…/resolve/main/model.gguf"
            aria-label="Hugging Face link to a GGUF file"
            className="min-h-11 min-w-0 flex-1 rounded-full border border-border bg-transparent px-4 text-sm outline-none focus:border-foreground/40"
          />
          {downloading ? (
            <button
              type="button"
              onClick={() => void desktopCall("local-models:cancel-downloads")}
              className="min-h-11 rounded-full border border-border px-4 text-sm hover:bg-hover"
            >
              Cancel
            </button>
          ) : (
            <button
              type="submit"
              disabled={!!busy || !url.trim()}
              className="flex min-h-11 items-center justify-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-40"
            >
              <DownloadIcon size={15} /> Download
            </button>
          )}
        </form>
        {progress && (
          <p className="text-xs text-muted">
            {progress.name}: {gb(progress.done)}
            {progress.total ? ` of ${gb(progress.total)} (${Math.round((progress.done / progress.total) * 100)}%)` : ""}
          </p>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </div>
  );
}
