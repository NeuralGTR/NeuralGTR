import { gate } from "@/lib/server/accounts/http";
import { notConnected, resolveExternal } from "@/lib/server/providers";
import { withConnections } from "@/lib/server/providers/context";
import { openaiRealtimeCall, openaiRealtimeSecret } from "@/lib/server/providers/openai";
import { realtimeSession, readRealtimeRequest } from "@/lib/voice/realtime-request";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * POST /api/voice/realtime: starts a realtime voice call on the chat's OpenAI connection (docs/product/web.md#realtime-voice).
 * Body: `{ model, sdp, voice?, language?, instructions? }`, `model` being the chat's `ext:` model id. Answers with
 * OpenAI's SDP answer. The native app sends `socket: true` for `sdp` and gets a `SocketPass`, which only the server in the
 * desktop app gives out. Only OpenAI connections: other providers' realtime APIs have their own formats.
 */
export async function POST(request: Request) {
  const parsed = readRealtimeRequest(await request.json().catch(() => null));
  if (typeof parsed === "string") return Response.json({ error: parsed }, { status: 400 });
  if (parsed.sdp === null && process.env.NEURALGTR_SURFACE !== "desktop") return Response.json({ error: "sdp must be a WebRTC offer." }, { status: 400 });
  // The user's key pays for the call, so the allowance doesn't apply; the per-minute and concurrent limits do.
  const who = await gate(request, { count: true, hosted: false });
  if (who instanceof Response) return who;
  try {
    return await withConnections(request, who.user, async () => {
      const ext = resolveExternal(parsed.model);
      if (!ext) return notConnected();
      if (ext.conn.share) return Response.json({ error: errorText("modelShares.noMedia") }, { status: 403 });
      if (ext.conn.kind !== "openai")
        return Response.json({ error: errorText("voice.realtimeNeedsOpenai") }, { status: 400 });
      // The account's service has that key, and only passes chats on.
      if (ext.conn.where === "relay") return Response.json({ error: errorText("voice.realtimeNeedsKeyHere") }, { status: 400 });
      const session = realtimeSession(parsed);
      return await (parsed.sdp === null ? openaiRealtimeSecret(ext.conn, session, request.signal) : openaiRealtimeCall(ext.conn, parsed.sdp, session, request.signal));
    });
  } finally {
    who.release();
  }
}
