import { ConnectionError, normalizeConnection, type ResolvedConnection } from "@/lib/models/providers";
import { body, gate } from "@/lib/server/accounts/http";
import { withConnections, currentConnections } from "@/lib/server/providers/context";
import { providerModels } from "@/lib/server/providers";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Checks a connection before (or after) it is saved by listing its models: `{connection}` with
 * its key as typed, or `{id}` for one already saved (the account's or this device's header).
 * Works for guests too. The address goes through the SSRF guard like every provider request.
 */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  const b = await body<{ connection?: unknown; id?: unknown }>(request);
  return withConnections(request, who.user, async () => {
    let conn: ResolvedConnection | undefined;
    try {
      if (b.connection) {
        const c = normalizeConnection(b.connection, { requireKey: false });
        // Testing an edit without retyping the key: use the saved one.
        const saved = currentConnections().find((x) => x.id === c.id);
        // NeuralGTR Desktop has no key for the account's connections: without a retyped key, the service tests the saved one.
        if (saved?.where === "relay" && !c.key) conn = { ...saved, models: [] };
        else conn = { ...c, key: c.key || saved?.key || "", headers: Object.keys(c.headers).length ? c.headers : (saved?.headers ?? {}), where: "device" };
      } else if (typeof b.id === "string") conn = currentConnections().find((x) => x.id === b.id);
    } catch (e) {
      if (e instanceof ConnectionError) return Response.json({ ok: false, error: e.message }, { status: 400 });
      throw e;
    }
    if (!conn) return Response.json({ ok: false, error: errorText("providers.noSuch") }, { status: 404 });
    try {
      // The models the connection lists itself, not the ones typed in: the point is to reach it.
      const models = await providerModels({ ...conn, models: [] }, AbortSignal.timeout(10_000));
      return Response.json({ ok: true, models: models.map((m) => m.id).slice(0, 300) });
    } catch (e) {
      // fetch's own words ("fetch failed", "aborted due to timeout") say nothing to the user.
      const noAnswer = (e instanceof TypeError && e.message === "fetch failed") || (e instanceof DOMException && e.name === "TimeoutError");
      return Response.json({ ok: false, error: noAnswer ? errorText("providers.noAnswer") : e instanceof Error ? e.message : String(e) });
    }
  });
}
