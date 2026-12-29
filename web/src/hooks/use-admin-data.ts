"use client";

import { createElement, useCallback, useEffect, useRef, useState } from "react";

import { Notice } from "@/components/account/ui";
import { api } from "@/lib/accounts/client";

/**
 * Loads `path` (an admin API route), with a reload function and the error, if any. Null `path` loads nothing. When
 * `path` changes (another range or filter), an answer for an earlier one that arrives late is dropped.
 */
export function useAdminData<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const attempt = ++latest.current;
    try {
      const value = await api<T>(path);
      if (attempt !== latest.current) return;
      setData(value);
      setError(null);
    } catch (e) {
      if (attempt !== latest.current) return;
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [path]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);
  return { data, error, reload };
}

/** Runs one admin action at a time: `busy` while it runs, and a notice with its result or error. */
export function useAdminAction() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ kind: "ok", text });
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return { busy, run, notice: msg && createElement(Notice, { kind: msg.kind } as { kind: "ok" | "error"; children: string }, msg.text) };
}
