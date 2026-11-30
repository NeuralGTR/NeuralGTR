import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AccountPage } from "@/components/account/account-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.account");
  return { title: t("metaTitle"), robots: { index: false } };
}

export default function Page() {
  return <AccountPage />;
}
