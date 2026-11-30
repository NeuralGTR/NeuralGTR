import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { SharedLinkPage } from "@/components/share/shared-link-page";

// A read-only shared chat (docs/product/sharing.md#read-only-link): never listed by search engines.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.share");
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

export default function SharePage() {
  // The token is read in the browser (useParams), so the page renders behind a boundary.
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <SharedLinkPage />
    </Suspense>
  );
}
