import { errorText } from "@/lib/chat/api-errors";
import { providerHeaders } from "@/lib/models/device-providers";
import type { AccountConnection } from "@/lib/models/providers";

/** The browser side of /api/providers (connections kept in the account; docs/product/providers.md). */

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...providerHeaders(), ...(init.headers as Record<string, string> | undefined) },
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: unknown };
  if (!res.ok) throw new Error(errorText(json.error, `Request failed (${res.status})`));
  return json;
}

export const listAccountConnections = () => call<{ connections: AccountConnection[] }>("/api/providers").then((r) => r.connections);

export const saveAccountConnection = (input: Record<string, unknown>) =>
  call<{ connection: AccountConnection }>("/api/providers", { method: "POST", body: JSON.stringify(input) }).then((r) => r.connection);

export const deleteAccountConnection = (id: string) => call<{ ok: true }>(`/api/providers?id=${encodeURIComponent(id)}`, { method: "DELETE" });

export type TestResult = { ok: true; models: string[] } | { ok: false; error: string };

/** Lists a connection's models to check it works: one being typed (`connection`) or one saved (`id`). */
export async function testConnection(arg: { connection: Record<string, unknown> } | { id: string }): Promise<TestResult> {
  try {
    const res = await fetch("/api/providers/test", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...providerHeaders() },
      body: JSON.stringify(arg),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; models?: string[]; error?: unknown };
    return json.ok ? { ok: true, models: json.models ?? [] } : { ok: false, error: errorText(json.error, `Request failed (${res.status})`) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
