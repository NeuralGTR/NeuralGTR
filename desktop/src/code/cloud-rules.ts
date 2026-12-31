/**
 * Pure rules for Code sessions on a cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer), kept
 * free of the system's parts so they can be tested as tables; src/code/cloud.ts is their driver.
 */

import { isSessionId } from "@/lib/cloud/cloud-sessions";
import { COMMIT } from "@/lib/cloud/protocol";

/** Whether cloud sessions are offered: off until the owner tries them (NEURALGTR_CLOUD_SESSIONS=on). */
export const cloudSessionsOn = (env: Record<string, string | undefined>) => env.NEURALGTR_CLOUD_SESSIONS === "on";

/**
 * A git remote as the public https address the sandbox clones without credentials, or null: `https://host/owner/repo`
 * as it is, and `git@host:owner/repo.git` or `ssh://git@host/owner/repo` turned into it. Anything with a user name,
 * password, port, query or another scheme is null (the broker checks the address again).
 */
export function httpsRemote(raw: string): string | null {
  const t = raw.trim();
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,}):([A-Za-z0-9._~/-]+?)(?:\.git)?\/?$/.exec(t);
  if (scp) return clean(`https://${scp[1]}/${scp[2]}`);
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol === "ssh:" && u.username === "git" && !u.password && !u.port) return clean(`https://${u.hostname}${u.pathname}`);
  if (u.protocol !== "https:" || u.username || u.password) return null;
  return clean(u.href);
}

function clean(href: string): string | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.port || u.search || u.hash || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return null;
  const pathname = u.pathname.replace(/\/+$/, "").replace(/\.git$/, "");
  if (!/^\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)+$/.test(pathname) || pathname.split("/").includes("..")) return null;
  return `https://${u.hostname.toLowerCase()}${pathname}`;
}

/** What the window may ask to start: a session id, an https repository and a full commit id; null for anything else. */
export function startArgs(a: Record<string, unknown>): { session: string; repo: string; commit: string } | null {
  if (!isSessionId(a.session) || typeof a.repo !== "string" || typeof a.commit !== "string") return null;
  const repo = httpsRemote(a.repo);
  if (!repo || !COMMIT.test(a.commit)) return null;
  return { session: a.session, repo, commit: a.commit };
}

/** A tool call from the agent host: its session, the tool's name and its arguments; null for anything else. */
export function toolArgs(a: Record<string, unknown>): { session: string; name: string; args: Record<string, unknown> } | null {
  if (!isSessionId(a.session) || typeof a.name !== "string" || a.name.length > 80) return null;
  const args = a.args && typeof a.args === "object" && !Array.isArray(a.args) ? (a.args as Record<string, unknown>) : {};
  return { session: a.session, name: a.name, args };
}
