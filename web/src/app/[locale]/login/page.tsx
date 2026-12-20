import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AuthPage } from "@/components/account/auth-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.login");
  return { title: t("metaTitle"), robots: { index: false } };
}

export default function LoginPage() {
  // useSearchParams (?next, ?reset, ?invite) reads the request, so it renders behind a boundary.
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <AuthPage />
    </Suspense>
  );
}
