import { body, json, rateLimit, userRoute } from "@/lib/server/accounts/http";
import { deleteCodeShare, newCodeShareLink } from "@/lib/server/sharing/code-sessions";

type P = { id: string };

/** `{link: true}`: a new link; the old one stops working. Yours only. */
export const PATCH = userRoute<P>(async ({ request, user, client }, { id }) => {
  rateLimit(`share-code:${user.id}`, 60, 60 * 60_000);
  const b = await body<{ link?: unknown }>(request);
  if (b.link !== true) return json({ error: "Send {link: true} for a new link." }, { status: 400 });
  return json(await newCodeShareLink(id, user, client));
}, { cli: true });

/** Ends the link: the shared copy is deleted from the server. Yours only. */
export const DELETE = userRoute<P>(async ({ user, client }, { id }) => {
  await deleteCodeShare(id, user, client);
  return json({ ok: true });
}, { cli: true });
