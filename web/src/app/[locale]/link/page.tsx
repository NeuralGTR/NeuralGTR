import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { LinkDesktop } from "@/components/account/link-desktop";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.link");
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

export default function LinkPage() {
  // useSearchParams (the app's port, state and challenge) reads the request, so it renders behind a boundary.
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <LinkDesktop />
    </Suspense>
  );
}
