import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { AdminApp } from "@/components/admin/admin-app";
import { parseConsolePath } from "@/lib/admin-routes";
import { requestSurface } from "@/lib/server/request-surface";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.admin");
  return { title: t("metaTitle"), robots: { index: false } };
}

/**
 * Every console address (docs/product/admin.md#sections-and-links): `/admin`, `/admin/users`, `/admin/users/<id>`, ...
 * On the console's own host the proxy serves these at `/`, `/users`, `/users/<id>`.
 */
export default function Page({ params }: { params: Promise<{ path?: string[] }> }) {
  // The address is read per request, so the page renders behind a boundary.
  return (
    <Suspense fallback={<div className="h-dvh bg-background" />}>
      <Console params={params} />
    </Suspense>
  );
}

async function Console({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params;
  const route = parseConsolePath(path);
  if (!route) notFound();
  return <AdminApp base={(await requestSurface()) === "admin" ? "" : "/admin"} initial={route} />;
}
