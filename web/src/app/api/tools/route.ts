import { readPolicy, toolOff } from "@/lib/managed-policy";
import { gate } from "@/lib/server/accounts/http";
import { accountSearch } from "@/lib/server/providers/context";
import { withSearchBackend } from "@/lib/server/search-backends";
import { fetchTool, searchTool } from "@/lib/server/web-search";

/** The page as a whole (up to 1M characters): the caller cuts what the model reads and keeps the rest (lib/tools/tool-output.ts). */
const FETCH_TOOL_CHARS = 1_000_000;

/**
 * The web tools a model calls itself, in chats and NeuralGTR Code (lib/tools/web-tools.ts,
 * docs/product/web.md#tools): `web_search` (SearXNG, or the user's own search engine: this device's or the account's,
 * docs/product/search.md#search-backends) and `fetch_url` (the SSRF-guarded page reader).
 * Held to the same sign-in and per-minute limits as the other model routes; nothing asked is stored.
 */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  const body = (await request.json().catch(() => null)) as { tool?: unknown; args?: Record<string, unknown> } | null;
  const args = body?.args && typeof body.args === "object" ? body.args : {};
  // A team's managed policy (desktop app, docs/product/code.md#managed-policy) can turn the web tools off.
  if (typeof body?.tool === "string" && toolOff(readPolicy(process.env.NEURALGTR_MANAGED_POLICY), body.tool)) {
    who.release();
    return Response.json({ output: `Not run: your organization's policy turns off ${body.tool}.`, failed: true });
  }
  try {
    if (body?.tool === "web_search")
      return Response.json({ output: await withSearchBackend(request, () => searchTool(String(args.query ?? ""), request.signal), () => accountSearch(request, who.user)) });
    if (body?.tool === "fetch_url") return Response.json({ output: await fetchTool(String(args.url ?? ""), request.signal, FETCH_TOOL_CHARS) });
    return Response.json({ error: "Unknown tool." }, { status: 400 });
  } catch (e) {
    return Response.json({ output: `Error: ${e instanceof Error ? e.message : String(e)}`, failed: true });
  } finally {
    who.release();
  }
}
