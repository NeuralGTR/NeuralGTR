"use client";

import { useState } from "react";

import { detectLocation } from "@/lib/chat/location";

import { input, secondaryBtn } from "./settings-controls";

/**
 * Shown when a message needs the user's location ("restaurants near me", "weather tomorrow")
 * and none is set. The message waits: sharing (or typing a place) sends it with the location,
 * "Send without" sends it as it is.
 */
export function LocationPrompt({
  message,
  onLocation,
  onSkip,
  onNever,
}: {
  /** The waiting message, quoted so the user knows what will be sent. */
  message: string;
  onLocation: (place: string) => void;
  onSkip: () => void;
  onNever: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState("");
  const share = async () => {
    setBusy(true);
    setStatus(null);
    try {
      onLocation(await detectLocation());
    } catch (e) {
      setStatus((e as Error).message);
      setTyping(true);
    } finally {
      setBusy(false);
    }
  };
  const typed = draft.trim().slice(0, 120);
  return (
    <div
      role="region"
      aria-label="Share your location"
      className="mx-auto mb-2 flex w-full max-w-3xl flex-col gap-3 rounded-2xl border border-border bg-background px-4 py-3 shadow-soft"
    >
      <div className="min-w-0">
        <p className="text-sm font-medium">Share your location for this answer?</p>
        <p className="my-1 truncate text-sm text-foreground/80" title={message}>
          “{message}”
        </p>
        <p className="text-sm leading-5 text-muted">
          This depends on where you are, so the message waits until you choose. The app keeps only the city name, in this browser, and sends it with your
          messages. You can change it in Settings. {status && <span className="text-foreground">{status}</span>}
        </p>
      </div>
      {typing && (
        <form
          className="flex gap-2 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed) onLocation(typed);
          }}
        >
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="City, country"
            aria-label="Your location"
            maxLength={120}
            className={input}
          />
          <button
            type="submit"
            disabled={!typed}
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
          >
            Use
          </button>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void share()}
          disabled={busy}
          className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-60"
        >
          {busy ? "Finding you…" : "Share location"}
        </button>
        {!typing && (
          <button type="button" onClick={() => setTyping(true)} className={secondaryBtn}>
            Type a place
          </button>
        )}
        <button type="button" onClick={onSkip} className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover hover:text-foreground">
          Send without
        </button>
        <button type="button" onClick={onNever} className="ml-auto px-1 py-2 text-xs text-muted underline-offset-2 hover:underline">
          Don’t ask again
        </button>
      </div>
    </div>
  );
}
