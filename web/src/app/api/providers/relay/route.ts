import { aspectOf, MEDIA_LIMITS, offerFor, videoSeconds } from "@/lib/media/media";
import { AccountError } from "@/lib/server/accounts/store";
import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { claimMedia, generateImage, MediaError, pollVideo, returnMedia, startVideo } from "@/lib/server/media";
import { providerChat, providerModels } from "@/lib/server/providers";
import { EndpointError } from "@/lib/server/providers/endpoint";
import { accountSearchBackend } from "@/lib/server/providers/search-store";
import { accountAndShared } from "@/lib/server/providers/context";
import { backendSearch } from "@/lib/server/search-backends";
import type { RelayRequest } from "@/lib/server/providers/relay";
import type { ChatBody } from "@/lib/server/providers/shared";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * One request to a provider connection kept in the account, made here with its key, for a signed-in NeuralGTR Desktop
 * (or one web search with the account's search engine)
 * (docs/product/desktop.md#your-accounts-providers). The desktop app's own server has no account, so it can't read
 * the key; it sends the request it would have made, and the reply comes back as the provider gave it. The key never
 * leaves this server, and nothing asked or answered is stored. The web app never calls this: it has the keys here.
 */
export const POST = userHandler(async ({ request, user }) => {
  rateLimit(`relay:${user.id}`, 240, 60_000);
  const b = await body<RelayRequest>(request);
  if (b.op === "search") {
    const backend = await accountSearchBackend(user.id);
    if (!backend) throw new AccountError(errorText("providers.noSearchEngine"), 404);
    const extra = b.extra && typeof b.extra === "object" ? Object.fromEntries(Object.entries(b.extra).filter(([, v]) => typeof v === "string")) : {};
    try {
      return json({ hits: await backendSearch(backend, typeof b.query === "string" ? b.query.slice(0, 500) : "", request.signal, extra) });
    } catch (e) {
      // The backend's own words (refused key, no credits), never the key.
      throw new AccountError(e instanceof Error ? e.message : String(e), 502);
    }
  }
  const conn = typeof b.id === "string" ? (await accountAndShared(user.id)).find((c) => c.id === b.id) : undefined;
  if (!conn) throw new AccountError(errorText("providers.notInAccount"), 404);
  // A shared connection is for chats; the rest would spend the owner's key outside the share's limit.
  if (conn.share && b.op !== "chat" && b.op !== "models") throw new AccountError(errorText("modelShares.noMedia"), 403);
  const signal = request.signal;
  try {
    switch (b.op) {
      case "chat": {
        if (typeof b.model !== "string" || !b.model || !b.body || typeof b.body !== "object" || !Array.isArray((b.body as ChatBody).messages))
          throw new AccountError("A chat needs a model and messages.");
        return await providerChat(conn, b.model, b.body as ChatBody, signal);
      }
      case "models":
        // `all`: the models the provider lists itself, for Test connection (the ones typed in are skipped).
        return json({ models: await providerModels(b.all && !conn.share ? { ...conn, models: [] } : conn, AbortSignal.any([signal, AbortSignal.timeout(10_000)])) });
      case "image":
      case "video": {
        const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
        if (!prompt || prompt.length > MEDIA_LIMITS.prompt) throw new AccountError(errorText("media.promptLength", { max: MEDIA_LIMITS.prompt }));
        const offer = offerFor(conn.kind, b.op);
        if (!offer) throw new AccountError(`${conn.label} doesn't make ${b.op === "image" ? "pictures" : "videos"}.`);
        // The same daily cap as the media route, for this account (the desktop app's server caps its own calls too).
        const capped = claimMedia(user.id, b.op);
        if (capped) throw new AccountError(capped, 429);
        try {
          if (b.op === "image") return json({ file: await generateImage(conn, offer, prompt, aspectOf(b.aspect), signal) });
          return json({ job: await startVideo(conn, offer, prompt, aspectOf(b.aspect), videoSeconds(conn.kind, b.seconds), signal) });
        } catch (e) {
          returnMedia(user.id, b.op);
          throw e;
        }
      }
      case "poll":
        return json({ file: await pollVideo(conn, typeof b.job === "string" ? b.job : "", signal) });
      default:
        throw new AccountError("Unknown request.");
    }
  } catch (e) {
    if (e instanceof MediaError || e instanceof EndpointError) throw new AccountError(e.message, 502);
    throw e;
  }
});
