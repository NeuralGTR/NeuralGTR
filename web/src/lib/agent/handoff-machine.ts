/**
 * The "Continue in Code" dialog's lifecycle (lib/agent/handoff.ts, components/chat/handoff-dialog.tsx): it reads the
 * desktop app's projects, the user picks one (or opens another folder), edits the goal and starts. Pure, so it is
 * tested; hooks/use-code-handoff.ts drives it.
 */

import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { defaultGoal, handoffMessage, matchProject, type HandoffRequest } from "./handoff";

interface Form {
  req: HandoffRequest;
  goal: string;
  /** The chat's latest messages go along. */
  include: boolean;
}

export type HandoffState =
  | { status: "idle" }
  | ({ status: "loading" } & Form)
  | ({ status: "open"; projects: CodeProject[]; projectId: string | null; error: string | null } & Form)
  /** The desktop app's folder picker is open. */
  | ({ status: "adding"; projects: CodeProject[]; projectId: string | null } & Form);

export type HandoffEvent =
  | { type: "open"; req: HandoffRequest }
  | { type: "loaded"; id: string; projects: CodeProject[] }
  | { type: "failed"; id: string; error: string }
  | { type: "edit"; goal: string }
  | { type: "include"; on: boolean }
  | { type: "pick"; projectId: string }
  | { type: "add-folder" }
  /** The folder picker closed: the project it opened, or null when the user cancelled it. */
  | { type: "added"; id: string; project: CodeProject | null }
  | { type: "start" }
  /** The user closed it, or (with `id`) the reply that asked for it stopped. */
  | { type: "cancel"; id?: string };

/** A new request replaces any open one (its caller is told it was cancelled, hooks/use-code-handoff.ts). */
const opened = (req: HandoffRequest): HandoffState => ({
  status: "loading",
  req,
  goal: req.goal.trim() || defaultGoal(req.chat),
  include: true,
});

/** Projects as the dialog lists them: not a session's worktree, the newest first. */
const listed = (projects: CodeProject[]) => projects.filter((p) => !p.worktreeOf).sort((a, b) => b.addedAt - a.addedAt);

export function transition(s: HandoffState, ev: HandoffEvent): HandoffState {
  switch (ev.type) {
    case "open":
      return opened(ev.req);
    case "loaded": {
      if (s.status !== "loading" || s.req.id !== ev.id) return s;
      const projects = listed(ev.projects);
      // The model's hint, else the only project there is; otherwise the user picks.
      const pick = matchProject(projects, s.req.projectHint) ?? (projects.length === 1 ? projects[0] : null);
      return { status: "open", req: s.req, goal: s.goal, include: s.include, projects, projectId: pick?.id ?? null, error: null };
    }
    case "failed":
      if (s.status === "loading" && s.req.id === ev.id) return { status: "open", req: s.req, goal: s.goal, include: s.include, projects: [], projectId: null, error: ev.error };
      if (s.status === "adding" && s.req.id === ev.id) return { ...s, status: "open", error: ev.error };
      return s;
    case "edit":
      return s.status === "open" || s.status === "loading" ? { ...s, goal: ev.goal } : s;
    case "include":
      return s.status === "open" || s.status === "loading" ? { ...s, include: ev.on } : s;
    case "pick":
      return s.status === "open" && s.projects.some((p) => p.id === ev.projectId) ? { ...s, projectId: ev.projectId, error: null } : s;
    case "add-folder":
      return s.status === "open" ? { status: "adding", req: s.req, goal: s.goal, include: s.include, projects: s.projects, projectId: s.projectId } : s;
    case "added":
      if (s.status !== "adding" || s.req.id !== ev.id) return s;
      if (!ev.project) return { ...s, status: "open", error: null };
      return { ...s, status: "open", projects: [ev.project, ...s.projects.filter((p) => p.id !== ev.project!.id)], projectId: ev.project.id, error: null };
    case "start":
      return startOf(s) ? { status: "idle" } : s;
    case "cancel":
      if (s.status === "idle" || (ev.id !== undefined && s.req.id !== ev.id)) return s;
      return { status: "idle" };
  }
}

/** What starting now would do: the project and the session's first message; null while it can't start. */
export function startOf(s: HandoffState): { req: HandoffRequest; project: CodeProject; text: string; attachments: ReturnType<typeof handoffMessage>["attachments"] } | null {
  if (s.status !== "open" || !s.goal.trim()) return null;
  const project = s.projects.find((p) => p.id === s.projectId);
  if (!project) return null;
  return { req: s.req, project, ...handoffMessage(s.goal, s.req.chat, s.include) };
}

/** Selectors for the dialog. */
export const handoffBusy = (s: HandoffState) => s.status === "loading" || s.status === "adding";
export const handoffError = (s: HandoffState) => (s.status === "open" ? s.error : null);
