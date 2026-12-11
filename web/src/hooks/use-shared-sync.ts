"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { ApiError } from "@/lib/accounts/client";
import { isMine, mergeMessages, pushable, shareApi, sharedInfo, stubConversation } from "@/lib/sharing/client";
import { localProjectOf } from "@/lib/sharing/projects";
import type { SharedEvent, SharedMessage } from "@/lib/sharing/types";
import type { ChatMessage, Conversation, Project } from "@/types/chat";

/** How often a reply being written is sent to the others (ms). */
const PUSH_EVERY = 400;
/** Someone else's reply with no news for this long is treated as finished (they stopped or left). */
const TYPING_TIMEOUT = 20_000;

interface Options {
  conversations: Conversation[];
  setConversations: Dispatch<SetStateAction<Conversation[]>>;
  activeId: string | null;
  /** A shared chat this browser can no longer reach was dropped (open another one if it was open). */
  onGone: (convId: string) => void;
  /** The signed-in account; sharing is off without one. */
  meId: string | null;
  /** This browser's projects: a chat shared with a shared project goes into the local copy of it. */
  projects?: Project[];
}

/**
 * Keeps shared chats in step with the server (docs/product/sharing.md#how-it-works):
 * - on sign-in, lists your shared chats (adds the ones you were added to, drops the ones you left);
 * - sends your new and changed messages (a reply while it streams, a few times a second);
 * - follows the open shared chat live (server-sent events) and merges everyone else's messages.
 */
export function useSharedSync({ conversations, setConversations, activeId, onGone, meId, projects = [] }: Options) {
  const projectsRef = useRef(projects);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  // Read again when the window gets focus, so chats someone shared with a project you're in show up.
  const [listed, setListed] = useState(0);
  useEffect(() => {
    if (!meId) return;
    const onFocus = () => setListed((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [meId]);
  const t = useTranslations("chat.sync");
  // What the server has of each of your messages (as sent), so only changes are sent again.
  const sent = useRef(new Map<string, string>());
  const json = useRef(new WeakMap<ChatMessage, string>());
  const latest = useRef(conversations);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushing = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [typing, setTyping] = useState<{ convId: string; name: string } | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    latest.current = conversations;
  }, [conversations]);

  const asJson = (m: ChatMessage) => {
    let s = json.current.get(m);
    if (s === undefined) {
      s = JSON.stringify(pushable(m));
      json.current.set(m, s);
    }
    return s;
  };
  const remember = useCallback((messages: SharedMessage[]) => {
    for (const m of messages) sent.current.set(m.id, JSON.stringify(pushable(m)));
  }, []);

  /** This browser can no longer reach the chat: a member's copy goes, the owner keeps theirs unshared. */
  const gone = useCallback(
    (convId: string, message: string) => {
      setConversations((list) => {
        const c = list.find((x) => x.id === convId);
        if (!c?.shared) return list;
        if (c.shared.role === "owner") return list.map((x) => (x.id === convId ? { ...x, shared: undefined } : x));
        return list.filter((x) => x.id !== convId);
      });
      onGone(convId);
      setNotice(message);
    },
    [setConversations, onGone],
  );

  const patch = useCallback(
    (convId: string, fn: (c: Conversation) => Conversation) => setConversations((list) => list.map((c) => (c.id === convId ? fn(c) : c))),
    [setConversations],
  );

  // 1. Your shared chats, once per sign-in.
  useEffect(() => {
    if (!meId) return;
    let cancelled = false;
    shareApi.list().then(
      (items) => {
        if (cancelled) return;
        const byId = new Map(items.map((s) => [s.id, s]));
        setConversations((list) => {
          const known = new Set(list.flatMap((c) => (c.shared ? [c.shared.id] : [])));
          const next = list.flatMap((c): Conversation[] => {
            if (!c.shared) return [c];
            const s = byId.get(c.shared.id);
            if (s) return [{ ...c, title: s.title, shared: sharedInfo(s), updatedAt: Math.max(c.updatedAt, s.updatedAt) }];
            return c.shared.role === "owner" ? [{ ...c, shared: undefined }] : [];
          });
          for (const s of items) {
            if (known.has(s.id)) continue;
            const projectId = localProjectOf(projectsRef.current, s.project);
            next.push({ ...stubConversation(s), ...(projectId ? { projectId } : {}) });
          }
          return next.length ? next : list;
        });
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [meId, setConversations, listed]);

  // 2. Send your new and changed messages.
  const flush = useCallback(async () => {
    timer.current = null;
    if (!meId || flushing.current) return;
    flushing.current = true;
    let retry = false;
    try {
      for (const c of latest.current) {
        if (!c.shared) continue;
        const changed = c.messages.filter((m) => isMine(m, meId) && sent.current.get(m.id) !== asJson(m));
        if (!changed.length) continue;
        const shots = new Map(changed.map((m) => [m.id, asJson(m)]));
        try {
          const saved = await shareApi.put(c.shared.id, changed);
          for (const [id, s] of shots) sent.current.set(id, s);
          const byId = new Map(saved.map((m) => [m.id, m]));
          patch(c.id, (x) => ({
            ...x,
            messages: x.messages.map((m) => {
              const r = byId.get(m.id);
              return r ? { ...m, author: r.author, seq: r.seq, updatedAt: r.updatedAt } : m;
            }),
          }));
        } catch (e) {
          if (e instanceof ApiError && (e.status === 404 || e.status === 410)) gone(c.id, e.message);
          else if (e instanceof ApiError && e.status !== 429 && e.status < 500) {
            // Rejected for good (too large, not yours): don't send it again.
            for (const [id, s] of shots) sent.current.set(id, s);
            setNotice(e.message);
          } else retry = true;
        }
      }
    } finally {
      flushing.current = false;
    }
    if (retry) timer.current = setTimeout(() => void flush(), 3000);
  }, [meId, patch, gone]);

  useEffect(() => {
    if (!meId || timer.current) return;
    const pending = conversations.some((c) => c.shared && c.messages.some((m) => isMine(m, meId) && sent.current.get(m.id) !== asJson(m)));
    if (pending) timer.current = setTimeout(() => void flush(), PUSH_EVERY);
  }, [conversations, meId, flush]);

  // 3. Follow the open shared chat live.
  const active = conversations.find((c) => c.id === activeId);
  const sharedId = active?.shared?.id;
  useEffect(() => {
    if (!sharedId || !meId || !activeId) return;
    const convId = activeId;
    let closed = false;
    const load = () =>
      shareApi.get(sharedId).then(
        (d) => {
          if (closed) return;
          remember(d.messages);
          patch(convId, (c) => ({ ...c, title: d.title, shared: sharedInfo(d), messages: mergeMessages(c.messages, d.messages, meId, true) }));
        },
        (e) => {
          if (!closed && e instanceof ApiError && (e.status === 404 || e.status === 410)) gone(convId, e.message);
        },
      );
    const stopTyping = () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      setTyping(null);
    };
    const events = new EventSource(`/api/shared/${sharedId}/events`);
    // Also after every reconnect: catches up on whatever was missed meanwhile.
    events.onopen = () => void load();
    events.onerror = () => {
      // A closed stream (not a reconnect) means the chat or your access to it is gone; load says which.
      if (events.readyState === EventSource.CLOSED) void load();
    };
    events.onmessage = (ev) => {
      const e = JSON.parse(ev.data) as SharedEvent;
      if (e.type === "messages") {
        const theirs = e.messages.filter((m) => m.author.id !== meId);
        if (!theirs.length) return;
        patch(convId, (c) => ({ ...c, messages: mergeMessages(c.messages, theirs, meId), updatedAt: Date.now() }));
        const writing = theirs.find((m) => m.role === "assistant" && m.finish === null);
        const done = theirs.find((m) => m.role === "assistant" && m.finish !== null);
        if (writing) {
          setTyping({ convId, name: writing.author.name });
          if (typingTimer.current) clearTimeout(typingTimer.current);
          typingTimer.current = setTimeout(() => setTyping(null), TYPING_TIMEOUT);
        } else if (done) stopTyping();
      } else if (e.type === "deleted") {
        patch(convId, (c) => ({ ...c, messages: c.messages.filter((m) => m.id !== e.id) }));
      } else if (e.type === "chat") {
        patch(convId, (c) => ({ ...c, title: e.title }));
      } else if (e.type === "members") {
        patch(convId, (c) => (c.shared ? { ...c, shared: { ...c.shared, members: e.members } } : c));
      } else if (e.type === "removed") {
        events.close();
        gone(convId, e.reason ? t("removedByAdmin", { reason: e.reason }) : t("noLongerShared"));
      }
    };
    return () => {
      closed = true;
      events.close();
      stopTyping();
    };
  }, [sharedId, meId, activeId, patch, remember, gone, t]);

  // ---------------------------------------------------------------- actions

  /**
   * Shares a chat: copies it to the server with you as its owner. Returns its shared id (null when it can't be shared).
   * `project`: a shared project's id; the chat's people are then the project's (docs/product/sharing.md#shared-projects).
   */
  const share = useCallback(
    async (convId: string, project?: string): Promise<string | null> => {
      const c = latest.current.find((x) => x.id === convId);
      if (!c || !meId || c.private) return null;
      if (c.shared) return c.shared.id;
      const d = await shareApi.create(c.title, c.messages, project);
      remember(d.messages);
      patch(convId, (x) => ({ ...x, shared: sharedInfo(d), messages: mergeMessages(x.messages, d.messages, meId) }));
      return d.id;
    },
    [meId, patch, remember],
  );

  /** Owner: stops sharing (deleted from the server for everyone); this browser keeps its copy. */
  const stopSharing = useCallback(
    async (convId: string) => {
      const c = latest.current.find((x) => x.id === convId);
      if (!c?.shared) return;
      await shareApi.stop(c.shared.id);
      patch(convId, (x) => ({ ...x, shared: undefined }));
    },
    [patch],
  );

  /** Member: leaves the chat; this browser's copy goes too. */
  const leave = useCallback(
    async (convId: string) => {
      const c = latest.current.find((x) => x.id === convId);
      if (!c?.shared || !meId) return;
      await shareApi.removeMember(c.shared.id, meId);
      setConversations((list) => list.filter((x) => x.id !== convId));
      onGone(convId);
    },
    [meId, setConversations, onGone],
  );

  /** Removes a message for everyone (yours, or any as the owner). */
  const removeMessage = useCallback(
    async (convId: string, messageId: string) => {
      const c = latest.current.find((x) => x.id === convId);
      if (!c?.shared) return;
      const m = c.messages.find((x) => x.id === messageId);
      if (m?.seq !== undefined) await shareApi.removeMessage(c.shared.id, messageId);
      patch(convId, (x) => ({ ...x, messages: x.messages.filter((y) => y.id !== messageId) }));
    },
    [patch],
  );

  /** Owner: renames it for everyone. */
  const rename = useCallback(async (convId: string, title: string) => {
    const c = latest.current.find((x) => x.id === convId);
    if (c?.shared?.role === "owner") await shareApi.update(c.shared.id, { title });
  }, []);

  /** Owner: turns the read-only link on (a new one) or off. Returns the link token. `sharedId`: a chat shared just now. */
  const setLink = useCallback(
    async (convId: string, on: boolean, sharedId?: string) => {
      const c = latest.current.find((x) => x.id === convId);
      const id = sharedId ?? c?.shared?.id;
      if (!id) return null;
      const d = await shareApi.update(id, { link: on });
      patch(convId, (x) => ({ ...x, shared: sharedInfo(d) }));
      return d.link;
    },
    [patch],
  );

  return {
    notice,
    dismissNotice: () => setNotice(null),
    /** Someone else's reply being written in the open chat (by whose message). */
    typing: typing && typing.convId === activeId ? typing.name : null,
    share,
    stopSharing,
    leave,
    removeMessage,
    rename,
    setLink,
  };
}
