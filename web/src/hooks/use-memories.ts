"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { createId, loadMemories, saveMemories } from "@/lib/chat/conversation-store";
import { pruneMemories } from "@/lib/chat/memory";
import type { Memory, MemoryCategory } from "@/types/chat";

/** The saved memories (docs/product/memory.md) and the edits you make to them in Settings → Memory. */
export function useMemories() {
  const [memories, setMemories] = useState<Memory[]>(loadMemories);
  // The latest memories for async work that outlives a render (applying GTR's changes after a reply).
  const memoriesRef = useRef(memories);
  useEffect(() => {
    memoriesRef.current = memories;
    saveMemories(memories);
  }, [memories]);

  const deleteMemory = useCallback((id: string) => setMemories((list) => list.filter((m) => m.id !== id)), []);
  const clearMemories = useCallback(() => setMemories([]), []);
  /** A memory you add yourself in Settings (kept over GTR's own when there are too many). */
  const addMemory = useCallback((text: string, category: MemoryCategory, projectId?: string) => {
    const t = text.replace(/\s+/g, " ").trim().slice(0, 300);
    if (!t) return;
    const now = Date.now();
    setMemories((list) =>
      pruneMemories([...list, { id: createId(), text: t, category, source: "manual", createdAt: now, updatedAt: now, ...(projectId ? { projectId } : {}) }]),
    );
  }, []);
  /** Edit, pin or rescope a memory. Editing the text makes it yours ("manual"). */
  const updateMemory = useCallback((id: string, patch: Partial<Pick<Memory, "text" | "category" | "pinned" | "projectId">>) => {
    setMemories((list) =>
      list.map((m) => {
        if (m.id !== id) return m;
        const next = { ...m, ...patch };
        if ("projectId" in patch && !patch.projectId) delete next.projectId;
        if (patch.text !== undefined) {
          const t = patch.text.replace(/\s+/g, " ").trim().slice(0, 300);
          if (!t || t === m.text) next.text = m.text;
          else Object.assign(next, { text: t, source: "manual", updatedAt: Date.now() });
        }
        return next;
      }),
    );
  }, []);

  return { memories, setMemories, memoriesRef, addMemory, updateMemory, deleteMemory, clearMemories };
}
