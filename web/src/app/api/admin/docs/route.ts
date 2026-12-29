import { revalidateTag } from "next/cache";

import { adminHandler, body, json } from "@/lib/server/accounts/http";
import { DOCS_TAG } from "@/lib/server/docs/live";
import { adminDocs, createDoc } from "@/lib/server/docs/store";
import { surface } from "@/lib/surface";
import { docsUrl } from "@/lib/docs/url";

/**
 * The docs site's pages for the console (docs/product/docs-site.md#the-admin-console), and where the site is: its own
 * address, or null when this server also serves it at /docs.
 */
export const GET = adminHandler("docs.view", async () => json({ items: await adminDocs(), site: surface() === "all" ? null : docsUrl() }));

/** A new page of its own, as a draft: `{ slug, text }`. */
export const POST = adminHandler("docs.manage", async ({ request, user, client }) => {
  const b = await body<{ slug?: unknown; text?: unknown }>(request);
  const doc = await createDoc(b.slug, b.text, user.id, client);
  revalidateTag(DOCS_TAG, { expire: 0 });
  return json({ doc }, { status: 201 });
});
