import { body, json, userRoute } from "@/lib/server/accounts/http";
import { deleteShared, getShared, renameShared, setLink } from "@/lib/server/sharing/store";

type P = { id: string };

/** The chat with its members and messages (members only). */
export const GET = userRoute<P>(async ({ user }, { id }) => json(await getShared(id, user)));

/** Owner only: `title` renames it; `link: true` makes a new read-only link (the old one stops working), `false` turns it off. */
export const PATCH = userRoute<P>(async ({ request, user, client }, { id }) => {
  const b = await body<{ title?: unknown; link?: unknown }>(request);
  if (b.title !== undefined) await renameShared(id, user, b.title);
  if (typeof b.link === "boolean") await setLink(id, user, b.link, client);
  return json(await getShared(id, user));
});

/** Owner only: stops sharing. The chat is deleted from the server for everyone. */
export const DELETE = userRoute<P>(async ({ user, client }, { id }) => {
  await deleteShared(id, user, client);
  return json({ ok: true });
});
