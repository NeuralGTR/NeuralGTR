import { revalidateTag } from "next/cache";

import { isSlug } from "@/lib/docs/url";
import { AccountError } from "@/lib/server/accounts/core";
import { adminRoute, body, json } from "@/lib/server/accounts/http";
import { DOCS_TAG } from "@/lib/server/docs/live";
import { adminDoc, docAction, saveDraft } from "@/lib/server/docs/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/** One docs page in the console (docs/product/docs-site.md#the-admin-console). */

const slugOf = (slug: string) => {
  if (!isSlug(slug)) throw new AccountError(errorText("docs.noSuchPage"), 404);
  return slug;
};

export const GET = adminRoute<{ slug: string }>("docs.view", async (_ctx, { slug }) => json({ doc: await adminDoc(slugOf(slug)) }));

/** Saves the draft: `{ text }`. The site is unchanged until it's published. */
export const PUT = adminRoute<{ slug: string }>("docs.manage", async ({ request, user, client }, { slug }) => {
  const b = await body<{ text?: unknown }>(request);
  return json({ doc: await saveDraft(slugOf(slug), b.text, user.id, client) });
});

/** `{ action }`: publish, unpublish, discard or rebase (lib/server/docs/store.ts `docAction`). */
export const POST = adminRoute<{ slug: string }>("docs.manage", async ({ request, user, client }, { slug }) => {
  const b = await body<{ action?: unknown }>(request);
  const doc = await docAction(slugOf(slug), b.action, user.id, client);
  revalidateTag(DOCS_TAG, { expire: 0 });
  return json({ doc });
});
