import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AccountPage } from "@/components/account/account-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.account");
  return { title: t("metaTitle"), robots: { index: false } };
}

/** The account page reads the query (its section and a Google round trip's result), so it renders per request. */
export const instant = false;

/** `/account?section=…` opens a section; `?google=linked|reauth` is the return from a Google round trip. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ section?: string | string[]; google?: string | string[] }>;
}) {
  const p = await searchParams;
  return (
    <AccountPage
      section={typeof p.section === "string" ? p.section : undefined}
      google={typeof p.google === "string" ? p.google : undefined}
    />
  );
}
