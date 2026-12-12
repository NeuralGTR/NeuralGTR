import { aspectOf, MEDIA_LIMITS, mediaCost, offerFor, pickConnection, videoSeconds, type MediaKind, type MediaReply } from "@/lib/media/media";
import { readPolicy, toolOff } from "@/lib/managed-policy";
import { clientOf, gate, networkOf } from "@/lib/server/accounts/http";
import { claimMedia, generateImage, MediaError, pollVideo, returnMedia, startVideo } from "@/lib/server/media";
import { EndpointError } from "@/lib/server/providers/endpoint";
import { currentConnections, withConnections } from "@/lib/server/providers/context";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Image and video generation with the user's own provider (docs/product/web.md#image-and-video-generation), for the
 * `generate_image` and `generate_video` tools in chats and NeuralGTR Code.
 *
 * - POST `{ kind: "image" | "video", prompt, aspect?, seconds?, connection? }`: a picture comes back whole; a video
 *   starts and comes back as a job to poll.
 * - GET `?connection=&job=`: where that video stands, and the file once it is done.
 *
 * Held to the model routes' sign-in and per-minute limits, plus the daily cap in lib/server/media.ts. The key is the
 * user's own (this request's connections), so nothing here is billed to us; nothing asked or made is stored.
 */

const reply = (r: MediaReply, status = 200) => Response.json(r, { status });
const fail = (error: string, status = 400) => reply({ status: "error", error }, status);

function failure(e: unknown, signal: AbortSignal) {
  if (e instanceof MediaError || e instanceof EndpointError) return fail(e.message, 502);
  if (signal.aborted) return fail(errorText("media.stopped"), 499);
  return fail(`The provider is unreachable: ${e instanceof Error ? e.message : String(e)}`, 502);
}

export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const kind: MediaKind | null = body?.kind === "image" || body?.kind === "video" ? body.kind : null;
    const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
    if (!kind) return fail("kind is image or video.");
    if (!prompt) return fail(errorText("media.describe"));
    if (prompt.length > MEDIA_LIMITS.prompt) return fail(`The description can be at most ${MEDIA_LIMITS.prompt} characters.`);
    const tool = kind === "image" ? "generate_image" : "generate_video";
    if (toolOff(readPolicy(process.env.NEURALGTR_MANAGED_POLICY), tool)) return fail(`Not run: your organization's policy turns off ${tool}.`, 403);
    return await withConnections(request, who.user, async () => {
      // A shared model is someone else's key, for chats only (docs/product/sharing.md#shared-models).
      const conn = pickConnection(currentConnections().filter((c) => !c.share), kind, typeof body?.connection === "string" ? body.connection : null);
      const offer = conn && offerFor(conn.kind, kind);
      if (!conn || !offer)
        return fail(`None of your providers makes ${kind === "image" ? "pictures" : "videos"}. Add an ${kind === "image" ? "OpenAI, xAI or Google Gemini" : "xAI or Google Gemini"} key in Settings → Models.`, 404);
      const owner = who.user?.id ?? `net:${networkOf(clientOf(request).ip)}`;
      // Claimed before the provider is called, so two calls at once can't both slip under the cap.
      const capped = claimMedia(owner, kind);
      if (capped) return fail(capped, 429);
      const aspect = aspectOf(body?.aspect);
      try {
        if (kind === "image") {
          const file = await generateImage(conn, offer, prompt, aspect, request.signal);
          return reply({ status: "done", ...file, provider: conn.label, model: offer.model, cost: mediaCost(offer, "image") });
        }
        const seconds = videoSeconds(conn.kind, body?.seconds);
        const job = await startVideo(conn, offer, prompt, aspect, seconds, request.signal);
        return reply({ status: "running", job, connection: conn.id, provider: conn.label, model: offer.model, cost: mediaCost(offer, "video", seconds) });
      } catch (e) {
        // Nothing was made: the call doesn't count toward the day.
        returnMedia(owner, kind);
        return failure(e, request.signal);
      }
    });
  } finally {
    who.release();
  }
}

export async function GET(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  try {
    const params = new URL(request.url).searchParams;
    const job = params.get("job") ?? "";
    const id = params.get("connection") ?? "";
    return await withConnections(request, who.user, async () => {
      const conn = currentConnections().find((c) => c.id === id && !c.share);
      const offer = conn && offerFor(conn.kind, "video");
      if (!conn || !offer) return fail(errorText("providers.notConnected"), 404);
      try {
        const file = await pollVideo(conn, job, request.signal);
        return file
          ? reply({ status: "done", ...file, provider: conn.label, model: offer.model, cost: 0 })
          : reply({ status: "running", job, connection: conn.id, provider: conn.label, model: offer.model, cost: 0 });
      } catch (e) {
        return failure(e, request.signal);
      }
    });
  } finally {
    who.release();
  }
}
