"use client";

import { useEffect, useRef, useState } from "react";

import { linkedWorkspaces } from "@/lib/chat/projects";
import { codeCall } from "@/lib/desktop/desktop-bridge";
import type { Memory, Project } from "@/types/chat";

/**
 * In the desktop app, hands the agent host each linked Code project's context (its NeuralGTR project's instructions
 * and memories) whenever it changes, so automations and `ngtr` in those folders get it without this window
 * (docs/product/web.md#projects). Projects arrive from storage after the first render, so nothing is sent until a
 * link is seen; an empty list is sent only to replace one sent before (the last link removed).
 */
export function useLinkedWorkspaces(projects: readonly Project[], memories: readonly Memory[], desktop: boolean): void {
  const [computer, setComputer] = useState<string | null>(null);
  useEffect(() => {
    if (!desktop) return;
    codeCall<{ computer?: { id: string } }>("code:info").then(
      (info) => setComputer(info.computer?.id ?? null),
      () => undefined,
    );
  }, [desktop]);

  const json = computer ? JSON.stringify(linkedWorkspaces(projects, memories, computer)) : null;
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!json || json === sent.current || (json === "{}" && sent.current === null)) return;
    sent.current = json;
    // Loaded when needed, so the chat's first load doesn't carry Code's host client.
    void import("@/lib/agent/sessions")
      .then((m) => m.setWorkspaces(JSON.parse(json)))
      .catch(() => {
        sent.current = null;
      });
  }, [json]);
}
