"use client";

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";

import { applyRemote, mergeSharedProjects, projectShareApi } from "@/lib/sharing/projects";
import type { Project } from "@/types/chat";

/** How often the list is read again while the page is open; a focused window reads it at once. */
const PULL_MS = 60_000;
/** A burst of edits (typing instructions, dropping several files) goes out as one change. */
const PUSH_MS = 800;

interface Options {
  /** Signed in, with shared projects on for this server (NEURALGTR_SHARED_PROJECTS). */
  on: boolean;
  projects: Project[];
  setProjects: Dispatch<SetStateAction<Project[]>>;
}

/**
 * Keeps shared projects in step with the server (docs/product/sharing.md#shared-projects): reads the list when the page
 * opens, when the window gets focus and every minute, and sends this browser's changes to a shared project's name,
 * description, instructions and files shortly after they're made. The last change wins.
 */
export function useSharedProjects({ on, projects, setProjects }: Options) {
  const latest = useRef(projects);
  useEffect(() => {
    latest.current = projects;
  }, [projects]);

  const pull = useCallback(async () => {
    try {
      const items = await projectShareApi.list();
      setProjects((list) => mergeSharedProjects(list, items));
    } catch {
      // Offline or signed out: the next pull tries again; local copies stay usable.
    }
  }, [setProjects]);

  useEffect(() => {
    if (!on) return;
    void pull();
    const timer = setInterval(() => void pull(), PULL_MS);
    const onFocus = () => void pull();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [on, pull]);

  // Changes made here: each dirty project is sent once; the server's answer becomes its synced copy.
  const dirty = on ? projects.filter((p) => p.shared?.dirty).map((p) => `${p.id}:${p.updatedAt ?? 0}`).join(",") : "";
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => {
      for (const p of latest.current) {
        if (!p.shared?.dirty) continue;
        const sentAt = p.updatedAt;
        projectShareApi.update(p.shared.id, p).then(
          (d) =>
            setProjects((list) =>
              list.map((x) => {
                if (x.id !== p.id) return x;
                // A newer edit made while this one was on its way stays dirty and goes next.
                const still = x.updatedAt !== sentAt;
                return still ? { ...x, shared: { ...x.shared!, syncedAt: d.updatedAt } } : applyRemote({ ...x, shared: { ...x.shared!, dirty: false } }, d);
              }),
            ),
          () => {
            // Kept dirty: the next change or pull of this page sends it again.
          },
        );
      }
    }, PUSH_MS);
    return () => clearTimeout(timer);
  }, [dirty, setProjects]);

  /** Shares a project; returns its shared id. */
  const share = useCallback(
    async (projectId: string): Promise<string | null> => {
      const p = latest.current.find((x) => x.id === projectId);
      if (!p) return null;
      if (p.shared) return p.shared.id;
      const d = await projectShareApi.create(p);
      setProjects((list) => list.map((x) => (x.id === projectId ? applyRemote({ ...x, shared: { id: d.id, role: "owner", ownerName: d.owner.name, members: 1, syncedAt: 0 } }, d) : x)));
      return d.id;
    },
    [setProjects],
  );

  /** Owner: deletes it for everyone (they keep their project); member: leaves (their copy goes). */
  const unshare = useCallback(
    async (projectId: string, meId: string) => {
      const p = latest.current.find((x) => x.id === projectId);
      if (!p?.shared) return;
      if (p.shared.role === "owner") {
        await projectShareApi.remove(p.shared.id);
        setProjects((list) =>
          list.map((x) => {
            if (x.id !== projectId) return x;
            const { shared: _old, ...rest } = x;
            void _old;
            return rest;
          }),
        );
      } else {
        await projectShareApi.removeMember(p.shared.id, meId);
        setProjects((list) => list.filter((x) => x.id !== projectId));
      }
    },
    [setProjects],
  );

  return { share, unshare, refresh: pull };
}
