import { api } from "@/lib/accounts/client";
import type { Project } from "@/types/chat";

import type { SharedProjectData, SharedProjectDetail, SharedProjectSummary } from "./types";

/**
 * The browser side of shared projects (docs/product/sharing.md#shared-projects): calls to /api/shared-projects and the
 * pure rules that fold the server's copies into this browser's projects. A shared project keeps its own local fields
 * (memories point at it, knowledge bases and Code links are each person's); only what members share is merged.
 */

/** What a project shares with its members. */
export const projectData = (p: Project): SharedProjectData => ({
  name: p.name,
  description: p.description ?? "",
  ...(p.icon ? { icon: p.icon } : {}),
  ...(p.color ? { color: p.color } : {}),
  instructions: p.instructions,
  files: p.files,
});

const sameData = (a: SharedProjectData, b: SharedProjectData) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `next` after a change to `prev`: a shared project whose shared part changed is marked to send (`dirty`), so the
 * sync sends it once and a copy from the server doesn't overwrite it before then.
 */
export function markChanged(prev: Project | undefined, next: Project): Project {
  if (!next.shared || (prev && sameData(projectData(prev), projectData(next)))) return next;
  return { ...next, shared: { ...next.shared, dirty: true } };
}

const shareOf = (r: SharedProjectSummary | SharedProjectDetail) => ({
  id: r.id,
  role: r.role,
  ownerName: r.owner.name,
  members: Array.isArray(r.members) ? r.members.length : r.members,
  syncedAt: r.updatedAt,
});

/** One server copy folded into the local project: its shared part, unless this browser has a change still to send. */
export function applyRemote(local: Project, r: SharedProjectSummary | SharedProjectDetail): Project {
  const share = shareOf(r);
  if (local.shared?.dirty) return { ...local, shared: { ...share, syncedAt: local.shared.syncedAt, dirty: true } };
  if (local.shared && (local.shared.syncedAt ?? 0) >= r.updatedAt) return { ...local, shared: { ...local.shared, ...share } };
  const { description: _d, icon: _i, color: _c, ...rest } = local;
  void [_d, _i, _c];
  const d = r.data;
  return {
    ...rest,
    name: d.name,
    instructions: d.instructions,
    files: d.files,
    ...(d.description ? { description: d.description } : {}),
    ...(d.icon ? { icon: d.icon } : {}),
    ...(d.color ? { color: d.color } : {}),
    updatedAt: r.updatedAt,
    shared: share,
  };
}

/**
 * This browser's projects after a full list from the server: copies it has are updated, projects shared with you that
 * it doesn't have are added (under the shared id), and a shared project the server no longer lists is gone for a
 * member (removed, or left elsewhere) and back to a plain project for its owner (deleted elsewhere: they keep theirs).
 */
export function mergeSharedProjects(local: readonly Project[], remote: readonly SharedProjectSummary[]): Project[] {
  const byShared = new Map(remote.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const out: Project[] = [];
  for (const p of local) {
    if (!p.shared) {
      out.push(p);
      continue;
    }
    const r = byShared.get(p.shared.id);
    if (r) {
      seen.add(r.id);
      out.push(applyRemote(p, r));
    } else if (p.shared.role === "owner") {
      const { shared: _old, ...rest } = p;
      void _old;
      out.push(rest);
    }
  }
  for (const r of remote) {
    if (seen.has(r.id)) continue;
    out.push(applyRemote({ id: r.id, name: "", instructions: "", files: [], createdAt: r.updatedAt }, r));
  }
  return out;
}

/** The local project a shared project is, for a chat shared with it. */
export const localProjectOf = (projects: readonly Project[], sharedId: string | null | undefined) =>
  sharedId ? projects.find((p) => p.shared?.id === sharedId)?.id : undefined;

export const projectShareApi = {
  list: () => api<{ items: SharedProjectSummary[] }>("/api/shared-projects").then((r) => r.items),
  get: (id: string) => api<SharedProjectDetail>(`/api/shared-projects/${id}`),
  create: (p: Project) => api<SharedProjectDetail>("/api/shared-projects", { body: { project: projectData(p) } }),
  update: (id: string, p: Project) => api<SharedProjectDetail>(`/api/shared-projects/${id}`, { method: "PATCH", body: { project: projectData(p) } }),
  remove: (id: string) => api(`/api/shared-projects/${id}`, { method: "DELETE" }),
  addMember: (id: string, email: string) => api(`/api/shared-projects/${id}/members`, { body: { email } }),
  removeMember: (id: string, userId: string) => api(`/api/shared-projects/${id}/members/${encodeURIComponent(userId)}`, { method: "DELETE" }),
};
