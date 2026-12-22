"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { errorSummary, folderFiles, readAttachments } from "@/lib/chat/attachments";
import { downloadFile } from "@/lib/chat/chat-export";
import { createId } from "@/lib/chat/conversation-store";
import { getFullText } from "@/lib/chat/file-store";
import {
  baseChars,
  exportBase,
  importBase,
  loadKnowledge,
  MAX_BASE_CHARS,
  MAX_BASES,
  MAX_SOURCE_CHARS,
  MAX_SOURCES,
  saveKnowledge,
  sourceIds,
} from "@/lib/knowledge/knowledge";
import { embedSources, forgetIndexes } from "@/lib/knowledge/search";
import { getText, pruneSources, putText, removeSources } from "@/lib/knowledge/store";
import { syncTexts } from "@/lib/knowledge/sync";
import type { Attachment, KnowledgeBase, KnowledgeSource } from "@/types/chat";

/** How long after a change the texts go to the account, and how soon a failed or unfinished round is tried again (ms). */
const SYNC_WAIT = 1_500;
const SYNC_RETRY = 60_000;

/** A page read by the app's server (or this computer's, in the desktop app), the way the model's fetch_url reads it. */
async function readPage(url: string): Promise<{ title: string; text: string }> {
  const res = await fetch("/api/tools", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tool: "fetch_url", args: { url } }),
  });
  const data = (await res.json().catch(() => ({}))) as { output?: string; failed?: boolean; error?: string };
  if (!res.ok || data.failed || !data.output) throw new Error((data.error ?? data.output ?? `HTTP ${res.status}`).replace(/^Error: /, ""));
  const split = data.output.indexOf("\n\n");
  return { title: /^Title: (.+)$/m.exec(data.output.slice(0, split))?.[1]?.trim() ?? "", text: data.output.slice(split + 2).trim() };
}

/**
 * The user's knowledge bases (docs/product/web.md#knowledge-bases): the list, adding and removing documents, and the
 * account's copy of the texts of those kept there (`meId`: signed in with sync on).
 */
export function useKnowledge(meId: string | null) {
  const t = useTranslations("settings.knowledge");
  const [bases, setBases] = useState<KnowledgeBase[]>(loadKnowledge);
  /** Documents being read, per base. */
  const [reading, setReading] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  /** Documents whose text is still on its way from the account. */
  const [missing, setMissing] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const basesRef = useRef(bases);

  useEffect(() => {
    basesRef.current = bases;
    saveKnowledge(bases);
  }, [bases]);

  // Once per load: texts no base has any more (a deletion from another device).
  useEffect(() => {
    void pruneSources(sourceIds(loadKnowledge()));
  }, []);

  // The texts of the bases kept in the account, after the list itself changed here or on another device.
  const syncing = useRef(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!meId) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const id = setTimeout(async () => {
      if (syncing.current) {
        retry = setTimeout(() => setRound((n) => n + 1), SYNC_WAIT);
        return;
      }
      syncing.current = true;
      let again = false;
      try {
        const left = await syncTexts(meId, basesRef.current);
        setMissing(left.missing);
        setSyncError(null);
        again = left.missing > 0;
      } catch (e) {
        setSyncError(e instanceof Error ? e.message : String(e));
        again = true;
      } finally {
        syncing.current = false;
      }
      if (again) retry = setTimeout(() => setRound((n) => n + 1), SYNC_RETRY);
    }, SYNC_WAIT);
    return () => {
      clearTimeout(id);
      clearTimeout(retry);
    };
  }, [meId, bases, round]);

  const update = useCallback((id: string, fn: (b: KnowledgeBase) => KnowledgeBase) => setBases((list) => list.map((b) => (b.id === id ? fn(b) : b))), []);
  const drop = useCallback((ids: string[]) => {
    forgetIndexes(ids);
    void removeSources(ids);
  }, []);

  const create = useCallback((name: string): string | null => {
    if (basesRef.current.length >= MAX_BASES) {
      setError(t("tooMany", { max: MAX_BASES }));
      return null;
    }
    const base: KnowledgeBase = { id: createId(), name: name.trim().slice(0, 80), sources: [], createdAt: Date.now() };
    setBases((list) => [...list, base]);
    return base.id;
  }, [t]);

  const remove = useCallback(
    (id: string) => {
      const base = basesRef.current.find((b) => b.id === id);
      setBases((list) => list.filter((b) => b.id !== id));
      if (base) drop(base.sources.map((s) => s.id));
    },
    [drop],
  );

  /** Adds documents, each replacing the one it is a newer copy of (the same path, or the same address). */
  const put = useCallback(
    (id: string, added: KnowledgeSource[]) => {
      const key = (s: KnowledgeSource) => s.url ?? `file:${s.path ?? s.name}`;
      const fresh = new Map(added.map((s) => [key(s), s]));
      const old = basesRef.current.find((b) => b.id === id)?.sources.filter((s) => fresh.has(key(s)) && fresh.get(key(s))!.id !== s.id) ?? [];
      const gone = new Set(old.map((s) => s.id));
      update(id, (b) => ({ ...b, sources: [...b.sources.filter((s) => !gone.has(s.id)), ...fresh.values()] }));
      drop([...gone]);
      // Found by meaning too, where an embedding server runs; search works without it meanwhile.
      void embedSources([...fresh.values()].map((s) => s.id), new AbortController().signal);
    },
    [update, drop],
  );

  const busy = useCallback((id: string, n: number) => setReading((r) => ({ ...r, [id]: Math.max(0, (r[id] ?? 0) + n) })), []);

  /** Keeps files' texts in the base as they are read, up to what it holds. `done` adds them and says what went wrong. */
  const keeper = useCallback(
    (base: KnowledgeBase) => {
      let room = MAX_BASE_CHARS - baseChars(base);
      let slots = MAX_SOURCES - base.sources.length;
      let full = false;
      const added: KnowledgeSource[] = [];
      const saves: Promise<void>[] = [];
      const failed: string[] = [];
      const keep = async (a: Attachment) => {
        const whole = (a.full ? await getFullText(a.id) : null) ?? a.text;
        const text = whole.slice(0, MAX_SOURCE_CHARS);
        if (text.length > room || slots <= 0) {
          full = true;
          return;
        }
        room -= text.length;
        slots--;
        try {
          await putText(a.id, text);
        } catch {
          failed.push(a.name);
          return;
        }
        // Cut here, or by whoever read it without room for the whole text.
        const cut = text.length < whole.length || (a.truncated && !a.full);
        added.push({ id: a.id, name: a.name, kind: "file", ...(a.path ? { path: a.path } : {}), chars: text.length, ...(cut ? { cut: true } : {}), addedAt: Date.now() });
      };
      return {
        read: (a: Attachment) => void saves.push(keep(a)),
        done: async (errors: string[]) => {
          await Promise.all(saves);
          if (added.length) put(base.id, added);
          if (failed.length) errors.unshift(t("notKept", { name: failed[0] }));
          if (full) errors.unshift(t("full", { sources: MAX_SOURCES, chars: MAX_BASE_CHARS }));
          setError(errorSummary(errors));
        },
      };
    },
    [put, t],
  );

  const addFiles = useCallback(
    async (id: string, all: File[]) => {
      setError(null);
      const base = basesRef.current.find((b) => b.id === id);
      if (!base) return;
      const inFolder = all.some((f) => f.webkitRelativePath);
      const files = inFolder ? folderFiles(all, MAX_SOURCES) : all;
      if (!files.length) return setError(t("emptyFolder"));
      const keep = keeper(base);
      busy(id, 1);
      const errors = await readAttachments(files, { onStart: (n) => busy(id, n - 1), onDone: () => busy(id, -1), onRead: keep.read });
      await keep.done(errors);
    },
    [busy, keeper, t],
  );

  /** Files that are read already, and what went wrong with others (the native app's host reads them). */
  const addRead = useCallback(
    async (id: string, files: Attachment[], errors: string[]) => {
      setError(null);
      const base = basesRef.current.find((b) => b.id === id);
      if (!base) return;
      const keep = keeper(base);
      files.forEach(keep.read);
      await keep.done(errors);
    },
    [keeper],
  );

  /** Reads a link into the base; one already there is read again. */
  const addLink = useCallback(
    async (id: string, raw: string) => {
      setError(null);
      const typed = raw.trim();
      const url = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
      // Chrome reads spaces in a host as %20, so words that aren't an address would count as one.
      if (/\s/.test(typed) || !URL.canParse(url)) return setError(t("badLink"));
      const base = basesRef.current.find((b) => b.id === id);
      if (!base) return;
      busy(id, 1);
      try {
        const page = await readPage(url);
        const text = page.text.slice(0, MAX_SOURCE_CHARS);
        const before = base.sources.find((s) => s.url === url);
        if (base.sources.length - (before ? 1 : 0) >= MAX_SOURCES || baseChars(base) - (before?.chars ?? 0) + text.length > MAX_BASE_CHARS)
          throw new Error(t("full", { sources: MAX_SOURCES, chars: MAX_BASE_CHARS }));
        const source: KnowledgeSource = { id: createId(), name: page.title || url, kind: "link", url, chars: text.length, addedAt: Date.now() };
        await putText(source.id, text);
        put(id, [source]);
      } catch (e) {
        setError(t("linkFailed", { link: typed, error: e instanceof Error ? e.message : String(e) }));
      } finally {
        busy(id, -1);
      }
    },
    [busy, put, t],
  );

  const removeSource = useCallback(
    (id: string, sourceId: string) => {
      update(id, (b) => ({ ...b, sources: b.sources.filter((s) => s.id !== sourceId) }));
      drop([sourceId]);
    },
    [update, drop],
  );

  const rename = useCallback((id: string, name: string) => update(id, (b) => ({ ...b, name: name.trim().slice(0, 80) || b.name })), [update]);
  const setSync = useCallback((id: string, sync: boolean) => update(id, (b) => ({ ...b, sync })), [update]);

  /** The base as a file someone else can add. */
  const exported = useCallback(
    async (id: string): Promise<{ name: string; text: string } | null> => {
      const base = basesRef.current.find((b) => b.id === id);
      if (!base) return null;
      const texts = new Map<string, string>();
      for (const s of base.sources) {
        const text = await getText(s.id);
        if (text !== null) texts.set(s.id, text);
      }
      setError(texts.size < base.sources.length ? t("exportPartial", { count: base.sources.length - texts.size }) : null);
      return { name: `${base.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "knowledge"}.knowledge.json`, text: exportBase(base, texts) };
    },
    [t],
  );
  const exportFile = useCallback(
    async (id: string) => {
      const file = await exported(id);
      if (file) downloadFile(file.name, file.text, "application/json");
    },
    [exported],
  );

  const importFile = useCallback(
    async (file: File) => {
      setError(null);
      const made = importBase(await file.text());
      if (!made || !made.base.sources.length) return setError(t("badFile", { name: file.name }));
      if (basesRef.current.length >= MAX_BASES) return setError(t("tooMany", { max: MAX_BASES }));
      try {
        for (const [id, text] of made.texts) await putText(id, text);
      } catch {
        void removeSources(made.texts.keys());
        return setError(t("notKept", { name: file.name }));
      }
      setBases((list) => [...list, made.base]);
      void embedSources([...made.texts.keys()], new AbortController().signal);
    },
    [t],
  );

  return { bases, setBases, reading, busy, error, missing, syncError, create, remove, rename, setSync, addFiles, addRead, addLink, removeSource, exported, exportFile, importFile };
}

export type Knowledge = ReturnType<typeof useKnowledge>;
